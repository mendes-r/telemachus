import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { fakeClaudeQuery, reply as claudeReply, result, type FakeScript } from "../support/fake-claude-query.js";
import { fakeCopilot, reply as copilotReply, type Script } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const flow = (provider: string) => `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { provider: ${provider}, name: m }
  - id: b
    instruction: Build it.
    model: { provider: ${provider}, name: m }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, name: Planning, steps: [a, b] }
`;
const noChatModel = () => {
  throw new Error("no chat model");
};

it("Claude Code: a compaction is recorded in the Run against the Step", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": flow("claude-code") });
  const a: FakeScript = async function* (claude) {
    await claude.nextUser();
    yield* claudeReply({ text: "A-DONE" });
    yield result();
  };
  const b: FakeScript = async function* (claude) {
    await claude.nextUser();
    yield {
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "auto", pre_tokens: 190000, post_tokens: 12000 },
    };
    yield* claudeReply({ text: "B-DONE" });
    yield result();
  };
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: noChatModel,
    hosts: { "claude-code": claudeCodeHost({ query: fakeClaudeQuery([a, b]).query }) },
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.events.filter((e) => e.type === "compacted")).toEqual([
    { type: "compacted", step: "b", tokensBefore: 190000, tokensAfter: 12000 },
  ]);
});

it("Copilot: a compaction is recorded in the Run against the Step", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": flow("copilot") });
  const compacting: Script = async (run) => {
    run.emit("session.compaction_complete", { success: true, preCompactionTokens: 900, postCompactionTokens: 100 });
    await copilotReply("B-DONE")(run);
  };
  const fake = fakeCopilot([copilotReply("A-DONE"), compacting]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: noChatModel,
    hosts: { copilot: createCopilotHost({ createClient: fake.createClient }) },
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.events.filter((e) => e.type === "compacted")).toEqual([
    { type: "compacted", step: "b", tokensBefore: 900, tokensAfter: 100 },
  ]);
});

it("an API Provider can't compact: overflowing the context window fails the Run naming the bound and the Step", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": flow("anthropic") });
  const a = new ScriptedChatModel([new AIMessage("A-OUT")]);
  const b = new ScriptedChatModel([
    () => {
      throw new Error("prompt is too long: 250000 tokens > 200000 maximum");
    },
  ]);
  let n = 0;
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => (n++ === 0 ? a : b),
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.status).toBe("failed");
  expect(record.error).toMatch(/Context Bound "g"/);
  expect(record.error).toMatch(/Step "b"/);
  expect(record.error).toMatch(/context window/);
  expect(record.error).toMatch(/can't compact/);
});
