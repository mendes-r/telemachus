import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it, vi } from "vitest";
import { openEngine, type Engine, type RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const APPROVED = `
name: Approved
steps:
  - { id: draft, instruction: Draft it., model: { name: m-draft } }
  - { id: publish, instruction: Publish it., model: { name: m-publish } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`;
const say = (s: string) => new AIMessage(s);

async function open(draft: AIMessage[], publish: AIMessage[]) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/a.yaml": APPROVED });
  const models = { "m-draft": new ScriptedChatModel(draft), "m-publish": new ScriptedChatModel(publish) };
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model as keyof typeof models],
  });
  const lists: RunRecord[][] = [];
  const stop = engine.onRunsChange((runs) => lists.push(runs));
  const latest = () => lists.at(-1)?.[0];
  return { lists, stop, latest };
}

it("publishes the Run list as a Run starts, pauses for approval, resumes and finishes", async () => {
  const { latest } = await open([say("Draft v1")], [say("published")]);
  const paused = await (await engine.startRun("a", {})).done;
  await vi.waitFor(() => expect(latest()).toMatchObject({ id: paused.id, status: "paused" }));
  expect(latest()?.pauses).toMatchObject([{ kind: "approval", step: "draft", output: "Draft v1" }]);

  await (
    await engine.approveRun(paused.id)
  ).done;
  await vi.waitFor(() => expect(latest()).toMatchObject({ id: paused.id, status: "succeeded" }));
});

it("publishes when a Run is cancelled while paused, and when its branch is discarded", async () => {
  const { latest } = await open([say("v1"), say("v2")], []);
  const first = await (await engine.startRun("a", {})).done;
  await engine.cancelRun(first.id);
  await vi.waitFor(() => expect(latest()).toMatchObject({ id: first.id, status: "cancelled" }));

  await engine.discardRun(first.id);
  await vi.waitFor(() => expect(latest()).toMatchObject({ id: first.id, discarded: true }));
});

it("publishes per change of status, not per event of a running Run", async () => {
  const { lists, latest } = await open([say("a long answer that streams")], [say("done")]);
  const paused = await (await engine.startRun("a", {})).done;
  await vi.waitFor(() => expect(latest()?.status).toBe("paused"));
  await (
    await engine.approveRun(paused.id)
  ).done;
  await vi.waitFor(() => expect(latest()?.status).toBe("succeeded"));
  // Start, pause, resume and finish. A Run emits many more events than that.
  expect(lists.length).toBeLessThanOrEqual(4);
  expect(paused.events.length).toBeGreaterThan(4);
});

it("stops publishing to a listener that unsubscribed", async () => {
  const { lists, stop } = await open([say("v1")], []);
  stop();
  await (
    await engine.startRun("a", {})
  ).done;
  await engine.idle();
  expect(lists).toEqual([]);
});
