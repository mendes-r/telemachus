import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AIMessageChunk } from "@langchain/core/messages";
import { openEngine, type Engine, type HostAdapter, type RunEvent } from "../../src/engine/index.js";
import { chatModelHost } from "../../src/engine/chat-model-host.js";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { runTurns, type TurnEvent } from "../../src/engine/turn-loop.js";
import { fakeClaudeQuery, reply, result } from "../support/fake-claude-query.js";
import { fakeCopilot } from "../support/fake-copilot.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace | undefined;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

async function run(turns: FakeTurn[]) {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": `
name: W
steps:
  - { id: a, instruction: Work., model: { provider: claude-code, name: m } }
`,
  });
  const opened = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => new ScriptedChatModel([]),
    hosts: { "claude-code": new FakeHost(turns) },
  });
  engine = opened;
  const handle = await opened.startRun("w", {});
  const heard: RunEvent[] = [];
  await opened.subscribe(handle.id, (e) => heard.push(e));
  const record = await handle.done;
  return { heard, record, engine: opened };
}

describe("a model's reasoning", () => {
  it("is streamed to whoever is watching the Run, and ends when the reply does", async () => {
    const { heard } = await run([{ reasoning: "Let me see.", text: "Done." }]);
    expect(heard.filter((e) => e.type === "reasoning" || e.type === "activity")).toEqual([
      { type: "reasoning", step: "a", text: "Let me see." },
      { type: "activity", step: "a", text: "Done." },
      { type: "reasoning", step: "a", text: "" },
    ]);
  });

  it("is never saved with the Run, nor replayed", async () => {
    const { record, engine } = await run([{ reasoning: "Secret thoughts.", text: "Done." }]);
    expect(record.events.map((e) => e.type)).not.toContain("reasoning");
    const replayed: RunEvent[] = [];
    await engine.subscribe(record.id, (e) => replayed.push(e));
    expect(JSON.stringify(replayed)).not.toContain("Secret thoughts.");
    await engine.close();
    const files = readdirSync(ws!.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    const holding = (text: string) =>
      files.filter((f) => readFileSync(join(f.parentPath, f.name)).includes(text)).map((f) => f.name);
    expect(holding("Done.")).toContain(`${record.id}.json`);
    expect(holding("Secret thoughts.")).toEqual([]);
  });
});

/** What the Turn loop hears from one reply of a host: its reasoning and its text. */
async function heardFrom(host: HostAdapter) {
  const events: TurnEvent[] = [];
  await runTurns({
    host,
    model: { provider: "p", model: "m" },
    systemPrompt: "sys",
    opening: ["go"],
    tools: [],
    turnLimit: 1,
    cwd: "/tmp",
    emit: (e) => events.push(e),
  });
  return events.filter((e) => e.type === "reasoning" || e.type === "text");
}

const mapped = [
  { type: "reasoning", delta: "Hmm." },
  { type: "text", delta: "Hi." },
  { type: "reasoning", delta: "" },
];

describe("reasoning from a Provider", () => {
  it("comes from Claude Code, which is only asked to show it, not to think more", async () => {
    const claude = fakeClaudeQuery([
      async function* (c) {
        await c.nextUser();
        yield* reply({ thinking: "Hmm.", text: "Hi." });
        yield result();
      },
    ]);
    expect(await heardFrom(claudeCodeHost({ query: claude.query }))).toEqual(mapped);
    const [{ options }] = claude.sessions;
    expect(options.extraArgs).toEqual({ "thinking-display": "summarized" });
    expect(options).not.toHaveProperty("thinking");
    expect(options).not.toHaveProperty("maxThinkingTokens");
    expect(options).not.toHaveProperty("effort");
  });

  it("comes from Copilot when it streams it", async () => {
    const copilot = fakeCopilot([
      ({ emit }) => {
        emit("assistant.turn_start", { turnId: "t" });
        emit("assistant.reasoning_delta", { deltaContent: "Hmm.", reasoningId: "r" });
        emit("assistant.message_delta", { deltaContent: "Hi.", messageId: "m" });
        emit("assistant.message", { content: "Hi.", messageId: "m" });
        emit("session.idle");
      },
    ]);
    expect(
      await heardFrom(createCopilotHost({ createClient: copilot.createClient, ghToken: async () => "gho_test" })),
    ).toEqual(mapped);
  });

  it.each([
    [
      "a thinking block",
      {
        content: [
          { type: "thinking", thinking: "Hmm." },
          { type: "text", text: "Hi." },
        ],
      },
    ],
    ["reasoning_content", { content: "Hi.", additional_kwargs: { reasoning_content: "Hmm." } }],
  ])("comes from an API model that sends %s", async (_, message) => {
    const model = new ScriptedChatModel([new AIMessageChunk(message)]);
    expect(await heardFrom(chatModelHost(model))).toEqual(mapped);
  });
});
