import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { reduceRun, runDetails, type RunModel } from "../../src/ui/run-model.js";

const measure = (n: number) => ({
  inputTokens: n,
  inheritedInputTokens: 0,
  ownInputTokens: n,
  outputTokens: n * 2,
  costUsd: n / 100,
  estimatedCostUsd: 0,
  latencyMs: n * 10,
  attempts: 1,
  turns: n,
  credits: 0,
  questions: n,
  waitedMs: n * 5,
  visits: 1,
});
const started = (step: string): RunEvent => ({ type: "step-started", step });
const output = (step: string, text: string): RunEvent => ({ type: "step-output", step, output: text });
const requested = (step: string, text: string): RunEvent => ({ type: "approval-requested", step, output: text });
const paused = (step: string): RunEvent => ({ type: "run-paused", step, reason: "waiting for approval" });
const decided = (step: string, decision: "approved" | "rejected", comment?: string): RunEvent => ({
  type: "approval-decided",
  step,
  decision,
  comment,
});
const finished = (status: "succeeded" | "failed" | "cancelled", error?: string): RunEvent => ({
  type: "run-finished",
  status,
  error,
});

/** What the first thing waited on is: a pause, or a question. */
const pauseIn = ({ waits: [wait] }: RunModel) => (wait?.kind === "pause" ? wait.pause : undefined);
const askedIn = (events: RunEvent[]) => {
  const [wait] = reduceRun(events).waits;
  return wait?.kind === "question" ? wait.question : undefined;
};

describe("reduceRun", () => {
  it("is loading, and reads as running, until the first event arrives", () => {
    const model = reduceRun([]);
    expect(model).toMatchObject({ phase: "loading", status: "running", visits: [], stepStatus: {} });
  });

  it("follows a Run that is still going: the visited Step is active and shows as running", () => {
    const model = reduceRun([{ type: "run-started" }, started("a")]);
    expect(model).toMatchObject({ phase: "live", status: "running" });
    expect(model.visits).toEqual([{ id: "a", visit: 1, state: "active" }]);
    expect(model.stepStatus).toEqual({ a: "running" });
  });

  it("follows a Run to success: every Step with Output succeeded", () => {
    const model = reduceRun([
      { type: "run-started" },
      started("a"),
      output("a", "A"),
      started("b"),
      output("b", "B"),
      finished("succeeded"),
    ]);
    expect(model).toMatchObject({ phase: "finished", status: "succeeded" });
    expect(model.visits.map((v) => [v.id, v.state, v.output])).toEqual([
      ["a", "done", "A"],
      ["b", "done", "B"],
    ]);
    expect(model.stepStatus).toEqual({ a: "succeeded", b: "succeeded" });
  });

  it("shows the live Turn count of the active Step, starting over on its next attempt", () => {
    const turn = (n: number): RunEvent => ({ type: "turn", step: "a", turn: n });
    const events: RunEvent[] = [started("a"), turn(1), turn(2), turn(3)];
    expect(reduceRun(events).visits).toEqual([{ id: "a", visit: 1, state: "active", turn: 3 }]);
    expect(reduceRun([...events, turn(1)]).visits[0].turn).toBe(1);
  });

  it("shows a Step the Operator rejected as active again, with its Turn count", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "v1"),
      requested("draft", "v1"),
      paused("draft"),
      decided("draft", "rejected", "Too long"),
      { type: "turn", step: "draft", turn: 1 },
    ]);
    expect(model.visits[0]).toMatchObject({ state: "active", turn: 1 });
    expect(model.stepStatus).toEqual({ draft: "running" });
  });

  it("sums the Turns of the measured Steps", () => {
    const measured = (step: string, n: number): RunEvent => ({ type: "step-measured", step, measure: measure(n) });
    expect(runDetails(reduceRun([measured("a", 2), measured("b", 5)]), null).total.turns).toBe(7);
    expect(runDetails(reduceRun([measured("a", 2), measured("b", 5)]), null).total).toMatchObject({
      questions: 7,
      waitedMs: 35,
    });
  });

  it("counts a Step reached again by a loop as another visit", () => {
    const model = reduceRun([
      started("a"),
      output("a", "1"),
      started("b"),
      output("b", "x"),
      started("a"),
      output("a", "2"),
      finished("succeeded"),
    ]);
    expect(model.visits.map((v) => [v.id, v.visit, v.output])).toEqual([
      ["a", 1, "1"],
      ["b", 1, "x"],
      ["a", 2, "2"],
    ]);
  });

  it("pauses at an approval Guard with the Step's Output pending and the Step waiting", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "Draft v1"),
      requested("draft", "Draft v1"),
      paused("draft"),
    ]);
    expect(model).toMatchObject({ phase: "paused", status: "paused" });
    expect(pauseIn(model)).toEqual({ kind: "approval", step: "draft", output: "Draft v1" });
    expect(model.stepStatus).toEqual({ draft: "waiting" });
  });

  it("is live again once the Operator approves, and no longer pending", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "Draft v1"),
      requested("draft", "Draft v1"),
      paused("draft"),
      decided("draft", "approved"),
      started("publish"),
    ]);
    expect(model).toMatchObject({ phase: "live", status: "running" });
    expect(pauseIn(model)).toBeUndefined();
    expect(model.stepStatus).toEqual({ draft: "succeeded", publish: "running" });
  });

  it("pauses again after a rejection, with the new Output pending", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "v1"),
      requested("draft", "v1"),
      paused("draft"),
      decided("draft", "rejected", "Too long"),
      output("draft", "v2"),
      requested("draft", "v2"),
      paused("draft"),
    ]);
    expect(model.phase).toBe("paused");
    expect(pauseIn(model)).toMatchObject({ kind: "approval", output: "v2" });
    expect(model.events.filter((e) => e.type === "approval-decided")).toHaveLength(1);
  });

  it("is paused with nothing to approve when a Step runs out of attempts and pauses the Run", () => {
    const model = reduceRun([
      started("a"),
      { type: "attempt-failed", step: "a", attempt: 1, maxAttempts: 1, errors: ["bad"], output: "x" },
      { type: "run-paused", step: "a", reason: "Step a ran out of attempts" },
    ]);
    expect(model).toMatchObject({ phase: "paused", status: "paused" });
    expect(pauseIn(model)).toMatchObject({ kind: "exhausted", step: "a" });
    expect(model.stepStatus).toEqual({ a: "waiting" });
  });

  it("does not take an earlier approval request for the pause a later Step ends in", () => {
    const model = reduceRun([
      started("a"),
      output("a", "A"),
      requested("a", "A"),
      paused("a"),
      decided("a", "approved"),
      started("b"),
      { type: "attempt-failed", step: "b", attempt: 1, maxAttempts: 1, errors: ["bad"], output: "x" },
      { type: "run-paused", step: "b", reason: "Step b ran out of attempts" },
    ]);
    expect(model.phase).toBe("paused");
    expect(pauseIn(model)).toMatchObject({ kind: "exhausted", step: "b" });
  });

  it("is finished, not paused, when the Run is cancelled while paused", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "v1"),
      requested("draft", "v1"),
      paused("draft"),
      finished("cancelled"),
    ]);
    expect(model).toMatchObject({ phase: "finished", status: "cancelled" });
    expect(pauseIn(model)).toBeUndefined();
    expect(model.stepStatus).toEqual({ draft: "succeeded" });
  });

  it("shows a Step that never produced Output as failed when the Run failed, and as not started when cancelled", () => {
    const failed = reduceRun([started("a"), finished("failed", "boom")]);
    expect(failed.stepStatus).toEqual({ a: "failed" });
    expect(failed.finished?.error).toBe("boom");
    expect(reduceRun([started("a"), finished("cancelled")]).stepStatus).toEqual({ a: "not-started" });
  });

  it("gives the same model for the same events, however they were delivered", () => {
    const events: RunEvent[] = [started("a"), output("a", "A"), requested("a", "A"), paused("a")];
    const incremental = events.map((_, i) => reduceRun(events.slice(0, i + 1))).at(-1);
    expect(incremental).toEqual(reduceRun(events));
  });
});

describe("runDetails", () => {
  const events: RunEvent[] = [
    started("a"),
    { type: "activity", step: "a", text: "Hel" },
    { type: "activity", step: "a", text: "lo" },
    { type: "step-measured", step: "a", measure: measure(1) },
    { type: "skill-loaded", step: "a", skill: "style", how: "required" },
    output("a", "A"),
    started("b"),
    { type: "activity", step: "b", text: "World" },
    { type: "attempt-failed", step: "b", attempt: 1, maxAttempts: 2, errors: ["bad"], output: "x" },
    { type: "step-measured", step: "b", measure: measure(2) },
    output("b", "B"),
    finished("succeeded"),
  ];
  const model = reduceRun(events);

  it("covers the whole Run, with totals summed", () => {
    const d = runDetails(model, null);
    expect(d.measured).toHaveLength(2);
    expect(d.total).toEqual({
      inputTokens: 3,
      inheritedInputTokens: 0,
      ownInputTokens: 3,
      outputTokens: 6,
      costUsd: 0.03,
      estimatedCostUsd: 0,
      latencyMs: 30,
      attempts: 2,
      turns: 3,
      credits: 0,
      questions: 3,
      waitedMs: 15,
      visits: 2,
    });
  });

  it("has the Run's elapsed time, and for one Step only its own", () => {
    const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
    const measured = (step: string): RunEvent => ({
      type: "step-measured",
      step,
      measure: { ...measure(1), latencyMs: 10_000, waitedMs: 0 },
      at: at(10),
    });
    const overlapping = reduceRun([started("a"), started("b"), measured("a"), measured("b")]);
    expect(runDetails(overlapping, null)).toMatchObject({ durationMs: 10_000, total: { latencyMs: 20_000 } });
    expect(runDetails(overlapping, "a").durationMs).toBe(10_000);
    // A Run saved before it was kept.
    expect(runDetails(model, null).durationMs).toBe(30);
  });

  it("narrows to one Step", () => {
    const d = runDetails(model, "b");
    expect(d.measured.map((e) => e.step)).toEqual(["b"]);
  });

  it("counts a rejected approval's retry as the same Visit, not a second one", () => {
    const visit = (n: number): RunEvent => ({
      type: "step-measured",
      step: "a",
      measure: { ...measure(n), attempts: n },
    });
    const d = runDetails(
      reduceRun([started("a"), visit(1), requested("a", "A"), paused("a"), decided("a", "rejected"), visit(2)]),
      "a",
    );
    expect(d.measured).toHaveLength(1);
    expect(d.total).toMatchObject({ turns: 2, attempts: 2, visits: 1 });
  });
});

describe("the question a Step is waiting on", () => {
  const asked = (question: string, questionId?: string): RunEvent => ({
    type: "question-asked",
    step: "a",
    attempt: 1,
    question,
    askedAt: "2026-01-01T00:00:00.000Z",
    ...(questionId ? { questionId } : {}),
  });
  const answered = (question: string, questionId?: string): RunEvent => ({
    type: "question-answered",
    step: "a",
    attempt: 1,
    question,
    answer: "x",
    outcome: "answered",
    askedAt: "2026-01-01T00:00:00.000Z",
    waitedMs: 1,
    ...(questionId ? { questionId } : {}),
  });

  it("is found by id, whatever order the questions were closed in", () => {
    const two = [started("a"), asked("One?", "q1"), asked("Two?", "q2")];
    expect(askedIn([...two, answered("One?", "q1")])).toMatchObject({ question: "Two?" });
    expect(askedIn([...two, answered("Two?", "q2")])).toMatchObject({ question: "One?" });
  });

  it("is none once every question is closed", () => {
    expect(askedIn([started("a"), asked("One?", "q1"), answered("One?", "q1")])).toBeUndefined();
  });

  it("is still paired by order in a Run record saved before questions had ids", () => {
    const events = [started("a"), asked("One?"), answered("One?"), asked("Two?")];
    expect(askedIn(events)).toMatchObject({ question: "Two?" });
    expect(askedIn([...events, answered("Two?")])).toBeUndefined();
  });
});

describe("what the Run waits on in Parallel Paths", () => {
  const waiting = (step: string, more: object = {}): RunEvent => ({
    type: "run-paused",
    kind: "approval",
    step,
    output: step,
    reason: "waiting for approval",
    othersGoOn: true,
    ...more,
  });
  const asks = (step: string, questionId: string): RunEvent => ({
    type: "question-asked",
    step,
    attempt: 1,
    question: "?",
    askedAt: "2026-01-01T00:00:00.000Z",
    questionId,
  });
  const going = [started("b"), started("c"), started("e")];
  const seen = (events: RunEvent[]) => reduceRun(events).waits.map((w) => [w.step, w.kind]);

  it("is each Step's wait, the longest first, while another goes on", () => {
    const events = [...going, asks("c", "q1"), asks("c", "q2"), output("b", "B"), waiting("b")];
    expect(seen(events)).toEqual([
      ["c", "question"],
      ["b", "pause"],
    ]);
    expect(reduceRun(events).phase).toBe("live");
    expect(seen([...events, waiting("e", { kind: "exhausted" })])).toHaveLength(3);
  });

  it("has another key each time the same Step waits", () => {
    const once = [...going, output("b", "B"), waiting("b")];
    const again: RunEvent[] = [
      { type: "approval-decided", step: "b", decision: "rejected", held: true },
      { type: "paths-stopped" },
      { type: "decision-applied", step: "b" },
      waiting("b"),
    ];
    const key = (events: RunEvent[]) => reduceRun(events).waits[0]!.key;
    expect(key([...once, ...again])).not.toBe(key(once));
  });

  it("no longer has what is decided for later, and says which decision that is", () => {
    const held: RunEvent = { type: "approval-decided", step: "b", decision: "approved", held: true };
    const model = reduceRun([...going, output("b", "B"), waiting("b"), held]);
    expect(model.waits).toEqual([]);
    expect(model.decided).toMatchObject([{ step: "b", decision: "approved" }]);
  });
});
