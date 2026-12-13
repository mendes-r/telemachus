import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type EngineOptions, type GuideQuestion } from "../../src/engine/index.js";
import { FakeHost } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

async function open(options: Partial<EngineOptions> = {}) {
  ws = createFixtureWorkspace(GUIDE_PROFILES);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("no model expected");
    },
    ...options,
  });
}

const ask = (model: string): GuideQuestion => ({
  model,
  messages: [{ role: "designer", text: "How?" }],
});

it("says which key is missing, without calling a model", async () => {
  await open();
  await expect(engine.askGuide(ask("anthropic"))).rejects.toMatchObject({
    code: "provider-unusable",
    message: expect.stringContaining("ANTHROPIC_API_KEY"),
  });
});

it("says how to sign in, and answers once the Designer has, without a restart", async () => {
  let problem: string | undefined = "Copilot is not signed in. Run `gh auth login`.";
  const host = Object.assign(new FakeHost([{ text: "Here." }]), { status: async () => ({ problem, models: [] }) });
  await open({ hosts: { copilot: host } });

  await expect(engine.askGuide(ask("copilot"))).rejects.toMatchObject({
    code: "provider-unusable",
    message: expect.stringContaining("gh auth login"),
  });
  problem = undefined;
  expect(await engine.askGuide(ask("copilot"))).toEqual({ reply: "Here." });
});

it("says when a subscription limit is reached and when it resets, and a later try is answered", async () => {
  const host = new FakeHost([
    { limit: { reason: "Five-hour limit reached", resetsAt: "2030-01-01T10:00:00.000Z" } },
    { text: "Here." },
  ]);
  await open({ hosts: { "claude-code": host } });

  await expect(engine.askGuide(ask("claude-code"))).rejects.toMatchObject({
    code: "limit-reached",
    message: "Five-hour limit reached (resets 2030-01-01T10:00:00.000Z)",
  });
  expect(await engine.askGuide(ask("claude-code"))).toEqual({ reply: "Here." });
});

it("passes on why a model call failed", async () => {
  const model = new ScriptedChatModel([
    () => {
      throw new Error("529 overloaded");
    },
    new AIMessage("Here."),
  ]);
  await open({ env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => model });

  await expect(engine.askGuide(ask("anthropic"))).rejects.toMatchObject({
    code: "model-failed",
    message: "529 overloaded",
  });
  expect(await engine.askGuide(ask("anthropic"))).toEqual({ reply: "Here." });
});

it("treats an empty reply as a failure rather than an answer", async () => {
  await open({ env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => new ScriptedChatModel([new AIMessage("")]) });
  await expect(engine.askGuide(ask("anthropic"))).rejects.toMatchObject({
    code: "model-failed",
    message: "The model gave no answer.",
  });
});

it("refuses a question without a Model Profile or something asked", async () => {
  await open({ env: { ANTHROPIC_API_KEY: "k" } });
  for (const bad of [
    ask(" "),
    ask(""),
    // A Provider and model of its own, which only Workflow files may still give.
    { ...ask("anthropic"), model: { provider: "anthropic", name: "m" } as unknown as string },
    { ...ask("anthropic"), messages: [] },
    { ...ask("anthropic"), messages: [{ role: "guide" as const, text: "Hello." }] },
    { ...ask("anthropic"), messages: [{ role: "designer" as const, text: "  " }] },
    {} as GuideQuestion,
  ])
    await expect(engine.askGuide(bad)).rejects.toMatchObject({ code: "invalid-question" });
});
