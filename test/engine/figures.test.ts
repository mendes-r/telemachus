import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { rejectedOutputs } from "../../src/engine/attempts.js";
import { openEngine, type RunEvent } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const usage = (i: number, o: number) => ({ input_tokens: i, output_tokens: o, total_tokens: i + o });
/** A reply that used `i` input and `o` output tokens. */
const reply = (content: string, i: number, o: number) => new AIMessage({ content, usage_metadata: usage(i, o) });
const choose = (next: string, i: number, o: number) =>
  new AIMessage({
    content: "",
    tool_calls: [{ name: "extract", args: { next }, id: "t" }],
    usage_metadata: usage(i, o),
  });

async function setup(yaml: string, replies: Record<string, AIMessage[]>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/p.yaml": yaml });
  const models = Object.fromEntries(Object.entries(replies).map(([k, v]) => [k, new ScriptedChatModel(v)]));
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model],
    pricing: { "m-i": { inputPerMTok: 1000, outputPerMTok: 2000 } },
  });
}

const loop = (guard = "") => `
name: Loop
steps:
  - id: implement
    instruction: Implement.
    model: { name: m-i }
  - id: review
    instruction: Review.
    model: { name: m-r }
    maxAttempts: 2
    output:
      type: json
      schema:
        type: object
        properties: { next: { type: string } }
        required: [next]
  - id: done
    instruction: Wrap up.
    model: { name: m-d }
transitions:
  - { from: implement, to: review }
  - { from: review, to: implement }
  - { from: review, to: done${guard} }
`;

it("a looped Step's figures are the sum over its Visits, and the Run total is the sum of its Steps", async () => {
  const engine = await setup(loop(), {
    "m-i": [reply("v1", 100, 10), reply("v2", 200, 20)],
    "m-r": [choose("implement", 1, 1), choose("done", 2, 2)],
    "m-d": [reply("ok", 5, 5)],
  });
  const record = await (await engine.startRun("p", {})).done;

  expect(record.measurements.steps.implement).toMatchObject({ inputTokens: 300, outputTokens: 30, attempts: 2 });
  expect(record.measurements.steps.implement.costUsd).toBeCloseTo(0.36, 6);
  expect(record.measurements.total).toMatchObject({ inputTokens: 308, outputTokens: 38, attempts: 5 });
  const [run] = (await engine.performance()).runs;
  expect(run.steps.implement).toMatchObject({ inputTokens: 300, outputTokens: 30, attempts: 2 });
  expect(run.total).toEqual(record.measurements.total);
});

const GATED = `
name: Gated
steps:
  - id: implement
    instruction: Draft.
    model: { name: m-i }
  - id: publish
    instruction: Publish.
    model: { name: m-p }
transitions:
  - { from: implement, to: publish, guard: { type: operator-approval } }
`;

it("a rejected then approved Step counts each Attempt once", async () => {
  const engine = await setup(GATED, {
    "m-i": [reply("v1", 100, 10), reply("v2", 200, 20)],
    "m-p": [reply("ok", 5, 5)],
  });
  const paused = await (await engine.startRun("p", {})).done;
  await (
    await engine.rejectRun(paused.id, "again")
  ).done;
  const record = await (await engine.approveRun(paused.id)).done;

  expect(record.measurements.steps.implement).toMatchObject({ inputTokens: 300, outputTokens: 30, attempts: 2 });
  expect(record.measurements.total).toMatchObject({ inputTokens: 305, outputTokens: 35, attempts: 3 });
  const [run] = (await engine.performance()).runs;
  expect(run.total).toEqual(record.measurements.total);
});

const measure = (inputTokens: number, attempts: number) => ({
  inputTokens,
  outputTokens: 0,
  costUsd: 0,
  latencyMs: 0,
  attempts,
});
const measured = (inputTokens: number, attempts: number): RunEvent => ({
  type: "step-measured",
  step: "implement",
  measure: measure(inputTokens, attempts),
});

/** A Run as stored before figures were summed: cumulative `step-measured` events, and only the last Visit kept. */
function writeOldRecord(events: RunEvent[]) {
  const stale = measure(50, 1);
  mkdirSync(join(ws.dir, ".telemachus/runs"), { recursive: true });
  writeFileSync(
    join(ws.dir, ".telemachus/runs/old.json"),
    JSON.stringify({
      id: "old",
      workflowId: "p",
      workflowName: "Gated",
      inputs: {},
      status: "succeeded",
      startedAt: "2026-01-01T00:00:00.000Z",
      outputs: {},
      measurements: { steps: { implement: stale }, total: stale },
      scores: {},
      approvals: [],
      events,
    }),
  );
}

it("a Run recorded before this change reads with correct figures", async () => {
  const engine = await setup(GATED, {});
  const started: RunEvent = { type: "step-started", step: "implement" };
  // Visit 1: rejected once, so measured twice (cumulative). Visit 2: measured once.
  writeOldRecord([started, measured(100, 1), measured(300, 2), started, measured(50, 1)]);

  const expected = { inputTokens: 350, attempts: 3 };
  expect((await engine.getRun("old"))?.measurements.steps.implement).toMatchObject(expected);
  const [run] = (await engine.performance()).runs;
  expect(run.steps.implement).toMatchObject(expected);
  expect(run.total).toMatchObject(expected);
});

it("a loop back by an ungated Transition from a Step with an approval Guard is a new Visit", async () => {
  // `review` leaves for `done` through an approval Guard, but first loops back by its ungated Transition.
  const engine = await setup(loop(", guard: { type: operator-approval }"), {
    "m-i": [reply("v1", 1, 1), reply("v2", 1, 1)],
    "m-r": [choose("implement", 10, 1), choose("nowhere", 20, 2), choose("done", 30, 3)],
  });
  const record = await (await engine.startRun("p", {})).done;

  // `review` has 2 Attempts per Visit, so the failed one in Visit 2 leaves it another.
  expect(record.status).toBe("paused");
  expect(record.pendingApproval?.step).toBe("review");
  expect(record.events.filter((e) => e.type === "step-started" && e.step === "review")).toHaveLength(2);
  expect(record.events.find((e) => e.type === "attempt-failed")).toMatchObject({ attempt: 1 });
  expect(record.measurements.steps.review).toMatchObject({ inputTokens: 60, outputTokens: 6, attempts: 3 });
});

it("each rejected Output is recoverable with its Visit, Attempt and reason", async () => {
  const engine = await setup(loop(", guard: { type: operator-approval }"), {
    "m-i": [reply("v1", 1, 1), reply("v2", 1, 1)],
    "m-r": [choose("implement", 1, 1), choose("nowhere", 1, 1), choose("done", 1, 1), choose("done", 1, 1)],
    "m-d": [reply("ok", 1, 1)],
  });
  const paused = await (await engine.startRun("p", {})).done;
  const record = await (await engine.rejectRun(paused.id, "Look again")).done;

  expect(rejectedOutputs(record.events)).toEqual([
    { step: "review", visit: 2, attempt: 1, output: expect.stringContaining("nowhere"), errors: [expect.any(String)] },
    { step: "review", visit: 2, attempt: 2, output: expect.stringContaining("done"), comment: "Look again" },
  ]);
});

it("tells the Visits of an older record apart where it did not mark a new one", () => {
  const output = (text: string): RunEvent => ({ type: "step-output", step: "implement", output: text });
  // Older Runs could loop back to a Step without a `step-started`, carrying the Attempt count on.
  const events: RunEvent[] = [
    { type: "step-started", step: "implement" },
    output("first"),
    { type: "attempt-failed", step: "implement", attempt: 2, maxAttempts: 3, errors: ["bad"], output: "x" },
  ];

  expect(rejectedOutputs(events)).toEqual([{ step: "implement", visit: 2, attempt: 1, output: "x", errors: ["bad"] }]);
});
