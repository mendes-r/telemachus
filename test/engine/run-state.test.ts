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
      pauses: [],
      asking: [],
      decided: [],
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
    const s = runState([started("a"), out("v1"), { ...approval, step: "a" } as RunEvent, rejected, turn(2)]);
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
    expect(s.pauses).toEqual([{ kind: "approval", step: "draft", output: "v1", to: ["publish"] }]);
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
    expect(s.pauses).toEqual([]);
  });

  it("is paused at a limit with its reason as the error, until resumed", () => {
    const s = runState([started("draft"), limit]);
    expect(s.pauses).toEqual([
      { kind: "limit", step: "draft", reason: "Usage limit reached", resetsAt: "2026-12-09T12:00:00.000Z" },
    ]);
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
    expect(s.pauses).toEqual([]);
    expect(s.asking).toEqual([]);
  });

  it("reads a pause saved before pauses had a kind", () => {
    const old: RunEvent[] = [
      { type: "approval-requested", step: "draft", output: "v1" },
      { type: "run-paused", step: "draft", reason: "Waiting" },
    ];
    expect(runState(old).pauses).toEqual([{ kind: "approval", step: "draft", output: "v1" }]);
    const resumable: RunEvent = { type: "run-paused", step: "a", reason: "Out", resumable: true };
    expect(runState([resumable]).pauses).toEqual([{ kind: "exhausted", step: "a", reason: "Out" }]);
  });

  describe("with Parallel Paths", () => {
    const out = (step: string): RunEvent => ({ type: "step-output", step, output: step.toUpperCase() });
    const waits = (step: string): RunEvent => ({
      ...approval,
      step,
      output: step.toUpperCase(),
      to: ["d"],
      othersGoOn: true,
    });
    const limited: RunEvent = { ...limit, step: "c", othersGoOn: true };
    const atWork = [started("b"), started("c"), started("e"), out("b"), waits("b")];

    it("is running while a path waits and another works, and paused once none works", () => {
      const s = runState(atWork);
      expect(s).toMatchObject({ status: "running", stepStatus: { b: "waiting", c: "running" } });
      expect(s.pauses).toEqual([{ kind: "approval", step: "b", output: "B", to: ["d"] }]);
      const both = runState([...atWork, limited]);
      expect(both.pauses.map((p) => p.step)).toEqual(["b", "c"]);
      expect(both.error).toBeUndefined();
      expect(both.visits.map((v) => v.state)).toEqual(["done", "stopped", "active"]);
      const paused = runState([...atWork, limited, out("e"), { type: "paths-stopped" }]);
      expect(paused).toMatchObject({ status: "paused", error: "Usage limit reached" });
    });

    it("keeps a decision made while another path works until it takes effect", () => {
      const rejected: RunEvent = {
        type: "approval-decided",
        step: "b",
        decision: "rejected",
        comment: "No",
        at: "t",
        held: true,
      };
      const resumed: RunEvent = { type: "run-resumed", step: "c", at: "u", held: true };
      const s = runState([...atWork, limited, rejected, resumed]);
      expect(s).toMatchObject({ status: "running", pauses: [], approvals: [{ step: "b", decision: "rejected" }] });
      expect(s.decided).toMatchObject([
        { kind: "approval", step: "b", decision: "rejected", comment: "No", at: "t" },
        { kind: "limit", step: "c", decision: "resumed", at: "u" },
      ]);
      expect(s.stepStatus).toMatchObject({ b: "waiting", c: "waiting" });
      const applied = runState([
        ...[...atWork, limited, rejected, resumed],
        { type: "decision-applied", step: "b" },
        { type: "decision-applied", step: "c" },
      ]);
      expect(applied).toMatchObject({ decided: [], stepStatus: { b: "running", c: "running" } });
    });

    it("leaves the others waiting when one is decided, and nothing waiting once the Run is over", () => {
      const paused = [...atWork, limited, out("e"), { type: "paths-stopped" } as const];
      const s = runState([...paused, { type: "approval-decided", step: "b", decision: "approved" }]);
      expect(s).toMatchObject({ status: "running", pauses: [{ step: "c" }], decided: [] });
      expect(s.error).toBeUndefined();
      expect(s.stepStatus).toMatchObject({ b: "succeeded", c: "waiting" });
      const over = runState([...paused, { type: "run-finished", status: "cancelled" }]);
      expect(over).toMatchObject({ status: "cancelled", pauses: [], decided: [] });
    });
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

it("lists every approval that Runs wait for, also of a Run that goes on in another path", () => {
  const run = { id: "r", workflowName: "W", startedAt: "t" };
  const waits = (step: string) => ({ kind: "approval" as const, step, output: "v1", to: ["publish"] });
  const limited = { kind: "limit" as const, step: "c", reason: "Limit" };
  const listed = { runId: "r", workflowName: "W", startedAt: "t", output: "v1", to: ["publish"] };
  expect(
    pendingApprovals([
      { ...run, status: "paused", pauses: [waits("a"), limited, waits("b")] },
      { ...run, id: "q", status: "running", pauses: [waits("a")] },
      { ...run, id: "s", status: "paused" },
      { ...run, id: "u", status: "succeeded" },
    ]),
  ).toEqual([
    { ...listed, step: "a" },
    { ...listed, step: "b" },
    { ...listed, runId: "q", step: "a" },
  ]);
});
