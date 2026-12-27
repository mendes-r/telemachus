import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { isFinished, pendingApprovals, runState, streamIsOver } from "../../src/engine/run-state.js";

const started = (step: string): RunEvent => ({ type: "step-started", step });
const approval: RunEvent = {
  type: "run-paused",
  kind: "approval",
  step: "draft",
  reason: 'Waiting for the Operator to approve Step "draft"',
  output: "v1",
  to: "publish",
};
const limit: RunEvent = {
  type: "run-paused",
  kind: "limit",
  step: "draft",
  reason: "Usage limit reached",
  resetsAt: "2026-12-09T12:00:00.000Z",
};

describe("runState", () => {
  it("is running with nothing yet when the Run has just started", () => {
    expect(runState([{ type: "run-started" }])).toEqual({
      status: "running",
      outputs: {},
      measurements: { steps: {}, total: expect.objectContaining({ turns: 0 }) },
      approvals: [],
      questions: [],
      answering: true,
      stepSpans: {},
      visits: [],
      stepStatus: {},
    });
  });

  it("follows the path taken: a looped Step is visited again, and a rejected Output is worked on again", () => {
    const out = (output: string): RunEvent => ({ type: "step-output", step: "a", output });
    const rejected: RunEvent = { type: "approval-decided", step: "a", decision: "rejected" };
    const turn = (n: number): RunEvent => ({ type: "turn", step: "a", turn: n }) as RunEvent;
    const s = runState([started("a"), out("v1"), approval, rejected, turn(2)]);
    expect(s.visits).toEqual([{ id: "a", visit: 1, state: "active", output: "v1", turn: 2 }]);
    expect(s.stepStatus).toEqual({ a: "running" });
    const looped = runState([started("a"), out("v1"), started("b"), started("a")]);
    expect(looped.visits.map((v) => [v.id, v.visit, v.state])).toEqual([
      ["a", 1, "done"],
      ["b", 1, "active"],
      ["a", 2, "active"],
    ]);
  });

  it("matches what Steps in Parallel Paths do to their own visits, however it is mixed", () => {
    const turn = (step: string, n: number): RunEvent => ({ type: "turn", step, turn: n });
    const out = (step: string): RunEvent => ({ type: "step-output", step, output: step.toUpperCase() });
    const asked = (step: string): RunEvent => ({
      type: "question-asked",
      step,
      attempt: 1,
      question: "Why?",
      askedAt: "t",
      questionId: step,
    });
    const mixed = [started("b"), started("c"), turn("b", 1), turn("c", 1), turn("b", 2)];
    const s = runState([...mixed, out("b"), started("b2")]);
    expect(s.visits).toEqual([
      { id: "b", visit: 1, state: "done", output: "B", turn: 2 },
      { id: "c", visit: 1, state: "active", turn: 1 },
      { id: "b2", visit: 1, state: "active" },
    ]);
    expect(s.stepStatus).toEqual({ b: "succeeded", c: "running", b2: "running" });
    expect(runState([...mixed, asked("c"), asked("b")]).stepStatus).toEqual({ b: "waiting", c: "waiting" });
  });

  it("says which Step failed the Run, which is the one at work in a record that doesn't mark it", () => {
    const old = runState([started("a"), { type: "run-finished", status: "failed", error: "no" }]);
    expect(old.stepStatus).toEqual({ a: "failed" });
    expect(old.visits).toEqual([{ id: "a", visit: 1, state: "stopped", failed: true }]);
  });

  it("is paused at an approval Guard with the Output and where approving leads", () => {
    const s = runState([started("draft"), { type: "step-output", step: "draft", output: "v1" }, approval]);
    expect(s).toMatchObject({ status: "paused", outputs: { draft: "v1" } });
    expect(s.pause).toEqual({ kind: "approval", step: "draft", output: "v1", to: "publish" });
    expect(s.error).toBeUndefined();
  });

  it("keeps the Operator's decision, with its time, and is running again after it", () => {
    const at = "2026-12-09T10:00:00.000Z";
    const s = runState([
      approval,
      { type: "approval-decided", step: "draft", decision: "rejected", comment: "No", at },
    ]);
    expect(s).toMatchObject({
      status: "running",
      approvals: [{ step: "draft", decision: "rejected", comment: "No", at }],
    });
    expect(s.pause).toBeUndefined();
  });

  it("is paused at a limit with its reason as the error, until resumed", () => {
    const s = runState([started("draft"), limit]);
    expect(s.pause).toEqual({
      kind: "limit",
      step: "draft",
      reason: "Usage limit reached",
      resetsAt: "2026-12-09T12:00:00.000Z",
    });
    expect(s.error).toBe("Usage limit reached");
    const resumed = runState([started("draft"), limit, { type: "run-resumed", step: "draft" }]);
    expect(resumed).toMatchObject({ status: "running" });
    expect(resumed.error).toBeUndefined();
  });

  it("is finished, with no pause and no open question, once the Run is cancelled while it waits", () => {
    const asked: RunEvent = {
      type: "question-asked",
      step: "draft",
      attempt: 1,
      question: "Why?",
      askedAt: "t",
      questionId: "q",
    };
    const s = runState([started("draft"), asked, approval, { type: "run-finished", status: "cancelled" }]);
    expect(s.status).toBe("cancelled");
    expect(s.pause).toBeUndefined();
    expect(s.question).toBeUndefined();
  });

  it("reads a pause saved before pauses had a kind", () => {
    const old: RunEvent[] = [
      { type: "approval-requested", step: "draft", output: "v1" },
      { type: "run-paused", step: "draft", reason: "Waiting" },
    ];
    expect(runState(old).pause).toEqual({ kind: "approval", step: "draft", output: "v1" });
    const resumable: RunEvent = { type: "run-paused", step: "a", reason: "Out", resumable: true };
    expect(runState([resumable]).pause).toEqual({ kind: "exhausted", step: "a", reason: "Out" });
  });

  it("follows the Operator's answering switch, on by default", () => {
    expect(runState([{ type: "answering-changed", answering: false }]).answering).toBe(false);
  });
});

it("a Run's stream is over once it is paused or finished, and only a finished Run is finished", () => {
  expect(streamIsOver(runState([started("a")]))).toBe(false);
  expect(streamIsOver(runState([approval]))).toBe(true);
  expect(isFinished("paused")).toBe(false);
  expect(isFinished("cancelled")).toBe(true);
});

it("lists the Runs waiting at an approval Guard", () => {
  const run = { id: "r", workflowName: "W", startedAt: "t" };
  expect(
    pendingApprovals([
      { ...run, status: "paused", pendingApproval: { step: "draft", output: "v1" } },
      { ...run, id: "s", status: "paused" },
      { ...run, id: "u", status: "succeeded" },
    ]),
  ).toEqual([{ runId: "r", workflowName: "W", startedAt: "t", step: "draft", output: "v1" }]);
});
