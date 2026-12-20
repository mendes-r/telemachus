import { AIMessage } from "@langchain/core/messages";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine, type EngineOptions, type GuideQuestion } from "../../src/engine/index.js";
import { fakeClaudeQuery, reply, result } from "../support/fake-claude-query.js";
import { fakeCopilot, reply as says } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const KNOW_HOW = readFileSync(new URL("../../src/engine/shipped/guide-know-how.md", import.meta.url), "utf8");

async function open(options: Partial<EngineOptions> = {}, files: Record<string, string> = {}) {
  ws = createFixtureWorkspace({ ...GUIDE_PROFILES, ...files });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => {
      throw new Error("no model expected");
    },
    ...options,
  });
  return engine;
}

const ask = (...texts: string[]): GuideQuestion => ({
  model: "anthropic",
  // Alternates Designer and Guide, ending on the Designer's question.
  messages: texts.map((text, i) => ({ role: i % 2 === 0 ? "designer" : "guide", text })),
});

describe("the Guide on an API Provider", () => {
  it("answers a question from the know-how it ships with, offering the model no tools", async () => {
    const model = new ScriptedChatModel([new AIMessage("Press Create in the Workflow switcher.")]);
    await open({ chatModelFactory: () => model });

    const answer = await engine.askGuide(ask("How do I make a Workflow?"));

    expect(answer).toEqual({ reply: "Press Create in the Workflow switcher." });
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].tools).toEqual([]);
    const [system, question] = model.calls[0].messages.map((m) => String(m.content));
    expect(KNOW_HOW.trim()).not.toBe("");
    expect(system).toContain(KNOW_HOW);
    expect(question).toBe("How do I make a Workflow?");
  });

  it("answers a follow-up with the earlier messages in view", async () => {
    const model = new ScriptedChatModel([new AIMessage("Click New Step again.")]);
    await open({ chatModelFactory: () => model });

    await engine.askGuide(ask("How do I add a Step?", "Click New Step.", "And a second one?"));

    const [, sent] = model.calls[0].messages.map((m) => String(m.content));
    expect(model.calls[0].messages).toHaveLength(2);
    expect(sent).toBe(
      [
        "Our conversation so far:",
        "Designer: How do I add a Step?",
        "Guide: Click New Step.",
        "Designer: And a second one?",
        "Answer my last message.",
      ].join("\n\n"),
    );
  });
});

describe("the Guide on a subscription Provider", () => {
  const on = (provider: string, ...texts: string[]): GuideQuestion => ({
    ...ask(...texts),
    model: `${provider}-sub`,
  });

  it("runs only the model on claude-code: no tools, nothing of the Workspace or its .env", async () => {
    const seen: string[] = [];
    const claude = fakeClaudeQuery([
      async function* (session) {
        seen.push(await session.nextUser());
        yield* reply({ text: "Open Details." });
        yield result();
      },
    ]);
    // The user's own environment, which is all a host gets.
    const host = claudeCodeHost({ query: claude.query, env: { HOME: "/home/designer" } });
    await open({ env: { SECRET_FROM_DOT_ENV: "s" }, hosts: { "claude-code": host } });

    expect(await engine.askGuide(on("claude-code", "Where is the model set?"))).toEqual({ reply: "Open Details." });

    expect(seen).toEqual(["Where is the model set?"]);
    const [{ options, closed }] = claude.sessions;
    expect(options).toMatchObject({ tools: [], allowedTools: [], mcpServers: {}, model: "sub-model" });
    expect(options.systemPrompt).toContain(KNOW_HOW);
    expect(options.persistSession).toBe(false);
    expect(options.env).not.toHaveProperty("SECRET_FROM_DOT_ENV");
    expect(options.cwd).not.toContain(ws.dir);
    expect(closed).toBe(true);
  });

  it("runs only the model on copilot, and keeps no session behind", async () => {
    const copilot = fakeCopilot([says("Open Details.")]);
    const host = createCopilotHost({ createClient: copilot.createClient, ghToken: async () => undefined });
    await open({ hosts: { copilot: host } });

    expect(await engine.askGuide(on("copilot", "Where is the model set?"))).toEqual({ reply: "Open Details." });

    const [session] = copilot.sessions;
    expect(session.config.tools).toEqual([]);
    expect(session.config.systemMessage.content).toContain(KNOW_HOW);
    expect(session.disconnected).toBe(true);
    expect(copilot.deleted).toEqual(["s1"]);
  });
});
