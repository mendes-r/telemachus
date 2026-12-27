import { describe, expect, it } from "vitest";
import { costOfEvents, examineRun, timesKept, visitAt } from "../../src/engine/run-times.js";
import { emptyMeasure } from "../../src/engine/measurements.js";
import type { RunEvent } from "../../src/engine/index.js";

/** A time so many seconds into the Run. */
const s = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
const call = (from: number, to: number, tool = "run_command", result = "ok"): RunEvent => ({
  type: "tool-call",
  step: "a",
  tool,
  args: {},
  result,
  startedAt: s(from),
  at: s(to),
});
const turn = (n: number, at: number): RunEvent => ({ type: "turn", step: "a", turn: n, at: s(at) });
const started = (at: number, step = "a"): RunEvent => ({ type: "step-started", step, at: s(at) });
const ended = (at: number): RunEvent => ({ type: "turn-ended", step: "a", at: s(at) });
const output = (at: number): RunEvent => ({ type: "step-output", step: "a", output: "o", at: s(at) });
const measured = (inputTokens: number, outputTokens: number): RunEvent => ({
  type: "step-measured",
  step: "a",
  measure: { ...emptyMeasure(), inputTokens, outputTokens, latencyMs: 7000, waitedMs: 1000, visits: 1 },
});
const finished = (at: number): RunEvent => ({ type: "run-finished", status: "succeeded", at: s(at) });
const answered = (from: number, to: number): RunEvent => ({
  type: "question-answered",
  step: "a",
  attempt: 1,
  question: "Which?",
  answer: "This",
  outcome: "answered",
  askedAt: s(from),
  waitedMs: (to - from) * 1000,
  questionId: "q",
});

describe("where a visit's time went", () => {
  it("splits it into the model, the tools and the Operator, counting overlapping calls once", () => {
    const [visit] = examineRun([
      { type: "run-started", at: s(0) },
      started(0),
      turn(1, 4), // announced at the model's first words, 4 s after the session started
      call(10, 20),
      call(5, 30),
      turn(2, 31),
      { type: "question-asked", step: "a", attempt: 1, question: "Which?", askedAt: s(33), questionId: "q" },
      answered(33, 93),
      call(33, 93, "ask_operator"),
      ended(100),
      output(101),
      finished(101),
    ]).visits;
    expect(visit!.time).toEqual({
      totalMs: 101_000,
      startingMs: 4_000,
      modelMs: 2_000 + 9_000,
      toolsMs: 25_000,
      operatorMs: 60_000,
      pausedMs: 0,
      otherMs: 1_000,
    });
  });

  it("tells visits, and the attempts within one, apart", () => {
    const { visits } = examineRun([
      { type: "run-started", at: s(0) },
      started(0),
      turn(1, 0),
      turn(2, 5),
      ended(10),
      { type: "attempt-failed", step: "a", attempt: 1, maxAttempts: 3, errors: ["no"], output: "x" },
      turn(1, 12),
      ended(20),
      output(20),
      measured(10, 1),
      { type: "run-paused", kind: "approval", step: "a", reason: "r", output: "o", at: s(20) },
      { type: "approval-decided", step: "a", decision: "rejected", comment: "again", at: s(50) },
      turn(1, 51),
      ended(60),
      output(60),
      measured(30, 3),
      started(60, "b"),
      { type: "step-output", step: "b", output: "o", at: s(61) },
      started(61),
      turn(1, 61),
      ended(65),
      output(65),
      measured(5, 5),
      finished(65),
    ]);
    expect(visits.map((v) => [v.step, v.visit, v.first, v.measure?.inputTokens])).toEqual([
      ["a", 1, 1, 30],
      ["b", 1, 16, undefined],
      ["a", 2, 18, 5],
    ]);
    expect(visits[0]!.attempts.map((a) => [a.first, a.turns, a.time?.startingMs, a.time?.modelMs])).toEqual([
      [2, 2, 0, 10_000],
      [6, 1, 2_000, 8_000],
      [12, 1, 1_000, 9_000],
    ]);
    expect(visits[0]!.time).toMatchObject({ totalMs: 60_000, pausedMs: 30_000, modelMs: 27_000, otherMs: 0 });
  });

  it("gives no split for a Run saved before Turns and calls had times, and says that they are missing", () => {
    const events: RunEvent[] = [
      { type: "run-started", at: s(0) },
      started(0),
      { type: "turn", step: "a", turn: 1 },
      { type: "tool-call", step: "a", tool: "search", args: {}, result: "x" },
      output(9),
      finished(9),
    ];
    const [visit] = examineRun(events).visits;
    expect(timesKept(events)).toBe("missing");
    expect(visit!.time).toEqual({ totalMs: 9_000, incomplete: true });
    expect(visit!.attempts[0]!.time).toEqual({ incomplete: true });
    expect(timesKept([...events, turn(1, 3)])).toBe("partly");
    expect(timesKept([turn(1, 3), ended(4)])).toBe("kept");
  });

  it("gives no end to a visit Telemachus stopped during: the Run was only found so later", () => {
    const [visit] = examineRun([
      { type: "run-started", at: s(0) },
      started(0),
      turn(1, 1),
      call(2, 3),
      { type: "run-finished", status: "failed", error: "Telemachus stopped while this Run was going", at: s(90_000) },
    ]).visits;
    // What the open Turn took besides its call is not known.
    const known = { startingMs: 1_000, modelMs: 0, toolsMs: 1_000, operatorMs: 0, incomplete: true };
    expect(visit!.time).toEqual({ ...known, pausedMs: 0 });
    expect(visit!.attempts[0]!.time).toEqual(known);
  });

  it("tells such a Run by the mark on its end, whatever its error says", () => {
    const [visit] = examineRun([
      started(0),
      turn(1, 1),
      call(2, 3),
      { type: "run-finished", status: "failed", error: "Reworded", foundStopped: true, at: s(90_000) },
    ]).visits;
    expect(visit!.time.totalMs).toBeUndefined();
  });
});

describe("what named events cost", () => {
  const events: RunEvent[] = [
    { type: "run-started", at: s(0) },
    started(0), // 1
    turn(1, 0), // 2
    call(2, 10, "run_command", "12345"), // 3
    call(5, 20, "search", "123"), // 4
    turn(2, 21), // 5
    answered(22, 32), // 6
    ended(40),
    output(40), // 8
    measured(100, 10), // 9
    { type: "run-paused", kind: "approval", step: "a", reason: "r", output: "o", at: s(40) }, // 10
    { type: "approval-decided", step: "a", decision: "approved", at: s(100) }, // 11
    finished(100),
  ];
  const cost = (...named: number[]) => costOfEvents(examineRun(events), named);

  it("counts time that overlaps, or is named twice, once", () => {
    expect(cost(3, 4, 3)).toEqual({ workMs: 18_000, resultCharacters: 8 });
    // The Turn holds the calls it asked for.
    expect(cost(2, 3, 4)).toEqual({ workMs: 21_000, resultCharacters: 8 });
  });

  it("keeps the wait for the Operator apart from the work", () => {
    expect(cost(5)).toEqual({ workMs: 9_000, waitMs: 10_000 });
    expect(cost(10)).toEqual({ workMs: 0, waitMs: 60_000 });
  });

  it("gives tokens only where a whole visit is named, once however it is named", () => {
    expect(cost(1, 9, 3)).toEqual({
      workMs: 30_000,
      waitMs: 70_000,
      inputTokens: 100,
      outputTokens: 10,
      resultCharacters: 5,
    });
  });

  it("claims nothing for an event that takes no time, and says when a time is not known", () => {
    expect(cost(8)).toEqual({});
    const old: RunEvent[] = [{ type: "step-started", step: "a" }, { type: "turn", step: "a", turn: 1 }, measured(4, 2)];
    expect(costOfEvents(examineRun(old), [1])).toEqual({ incomplete: true });
    // The visit's own measurement was always kept.
    expect(costOfEvents(examineRun(old), [0, 1])).toEqual({
      workMs: 7_000,
      waitMs: 1_000,
      inputTokens: 4,
      outputTokens: 2,
    });
  });

  describe("of a visit that went on after it was measured", () => {
    const rejected: RunEvent = { type: "approval-decided", step: "a", decision: "rejected", comment: "no", at: s(100) };
    /** Measured with 7 s of work and 1 s of waiting, then retried from second 100 on. */
    const retried = (...more: RunEvent[]): RunEvent[] => [
      started(0), // 0
      turn(1, 0),
      ended(8),
      output(8),
      measured(100, 10), // 4
      { type: "run-paused", kind: "approval", step: "a", reason: "r", output: "o", at: s(8) }, // 5
      rejected, // 6
      turn(1, 102), // 7
      call(105, 125, "run_command", "123"), // 8
      ...more,
    ];
    const stopped: RunEvent = { type: "run-finished", status: "failed", foundStopped: true, at: s(90_000) };
    const cut = (events: RunEvent[], ...named: number[]) => costOfEvents(examineRun(events), named);
    const tokens = { inputTokens: 100, outputTokens: 10, incomplete: true };

    it("adds what the times show when Telemachus stopped during the retry, once, and says that more is missing", () => {
      // The 7 s measured, and from the rejection to the last thing known of the retry; the pause was the Operator's.
      const whole = { workMs: 7_000 + 25_000, waitMs: 1_000 + 92_000, ...tokens };
      expect(cut(retried(stopped), 0)).toEqual(whole);
      expect(cut(retried(stopped), 4)).toEqual(whole);
      expect(cut(retried(stopped), 0, 4, 5, 7, 8)).toEqual({ ...whole, resultCharacters: 3 });
    });

    it.each(["cancelled", "failed"] as const)("says that the tokens are not all there when it %s", (status) => {
      expect(cut(retried(ended(130), { type: "run-finished", status, at: s(130) }), 0)).toEqual({
        workMs: 8_000 + 30_000,
        waitMs: 92_000,
        ...tokens,
      });
    });

    it("says so too when the retry has no times, and takes a later measurement for the whole", () => {
      const old: RunEvent[] = [
        { type: "step-started", step: "a" },
        measured(100, 10),
        { type: "approval-decided", step: "a", decision: "rejected" },
        { type: "turn", step: "a", turn: 1 },
      ];
      expect(cut(old, 0)).toEqual({ workMs: 7_000, waitMs: 1_000, ...tokens });
      expect(cut([...old, measured(300, 30)], 0)).toEqual({
        workMs: 7_000,
        waitMs: 1_000,
        inputTokens: 300,
        outputTokens: 30,
      });
    });

    it("gives what is known of a visit that was never measured", () => {
      expect(cut([started(0), turn(1, 1), call(2, 9), stopped], 0)).toEqual({ workMs: 9_000, incomplete: true });
    });
  });
});

describe("Visits that overlap, in Parallel Paths", () => {
  /** The same event, of another Step. */
  const of = (step: string, event: RunEvent) => ({ ...event, step }) as RunEvent;
  const measuredAt = (step: string, at: number, more = {}) => ({ ...of(step, measured(10, 1)), at: s(at), ...more });
  const events: RunEvent[] = [
    { type: "run-started", at: s(0) },
    started(0, "b"), // 1
    started(0, "c"), // 2
    of("b", turn(1, 2)), // 3
    of("c", turn(1, 3)), // 4
    { type: "question-asked", step: "c", attempt: 1, question: "Which?", askedAt: s(5), questionId: "q" }, // 5
    of("b", call(4, 10)), // 6
    of("b", ended(20)), // 7
    of("b", output(20)),
    measuredAt("b", 20),
    { type: "run-paused", kind: "approval", step: "b", reason: "r", output: "o", at: s(20) }, // 10
    of("c", answered(5, 50)), // 11
    of("c", call(52, 58)), // 12
    of("c", ended(60)),
    of("c", output(60)),
    measuredAt("c", 60), // 15
    { type: "approval-decided", step: "b", decision: "approved", at: s(100) }, // 16
    finished(100),
  ];
  const run = examineRun(events);

  it("have each their own time, split by their own events", () => {
    const [b, c] = run.visits;
    expect(b!.time).toEqual({
      totalMs: 100_000,
      startingMs: 2_000,
      modelMs: 12_000,
      toolsMs: 6_000,
      operatorMs: 0,
      pausedMs: 80_000,
      otherMs: 0,
    });
    expect(c!.time).toEqual({
      totalMs: 60_000,
      startingMs: 3_000,
      modelMs: 6_000,
      toolsMs: 6_000,
      operatorMs: 45_000,
      pausedMs: 0,
      otherMs: 0,
    });
  });

  it("have each their own events", () => {
    expect(run.visits.map((v) => [v.step, v.events])).toEqual([
      ["b", [1, 3, 6, 7, 8, 9, 10, 16]],
      ["c", [2, 4, 5, 11, 12, 13, 14, 15]],
    ]);
    expect([4, 10, 12, 16, 17].map((i) => visitAt(run, i)?.step)).toEqual(["c", "b", "c", "b", undefined]);
  });

  it("cost together the time in which either worked, and the wait in which neither did", () => {
    expect(costOfEvents(run, [2])).toMatchObject({ workMs: 15_000, waitMs: 45_000 });
    expect(costOfEvents(run, [1, 2])).toMatchObject({ workMs: 30_000, waitMs: 70_000 });
    // While c waited for its answer, b's call was at work.
    expect(costOfEvents(run, [6])).toEqual({ workMs: 6_000, resultCharacters: 2 });
  });

  it("end when a failure in one stopped the others, not once the Run had put its work away", () => {
    const { visits } = examineRun([
      started(0, "b"),
      started(0, "c"),
      of("b", turn(1, 1)),
      of("c", turn(1, 1)),
      of("c", ended(10)),
      measuredAt("c", 10, { stopped: true }),
      of("b", ended(10)),
      measuredAt("b", 10, { failed: true }),
      { type: "run-finished", status: "failed", error: "model down", at: s(14) },
    ]);
    expect(visits.map((v) => [v.step, v.time.totalMs, v.time.modelMs, v.spendLost, v.stopped])).toEqual([
      ["b", 10_000, 9_000, true, undefined],
      ["c", 10_000, 9_000, true, true],
    ]);
  });

  it("end where they waited when the Run failed, though it never paused for them", () => {
    const { visits } = examineRun([
      started(0, "b"),
      started(0, "c"),
      of("b", turn(1, 0)),
      of("c", turn(1, 0)),
      of("b", ended(10)),
      measuredAt("b", 10, { partial: true }),
      of("c", ended(30)),
      measuredAt("c", 30, { failed: true }),
      { type: "run-finished", status: "failed", error: "model down", at: s(30) },
    ]);
    expect(visits[0]!.time).toMatchObject({ totalMs: 10_000, modelMs: 10_000, otherMs: 0 });
  });

  describe("when the Operator decides while another path works", () => {
    const waiting = [
      started(0, "b"), // 0
      started(0, "c"),
      of("c", turn(1, 0)),
      of("b", turn(1, 0)),
      of("b", ended(10)),
      of("b", output(10)),
      measuredAt("b", 10),
      { type: "run-paused", kind: "approval", step: "b", reason: "r", output: "o", at: s(10), othersGoOn: true }, // 7
    ] as RunEvent[];
    const otherEnds = [of("c", ended(60)), of("c", output(60)), measuredAt("c", 60)];
    const decided = (decision: "approved" | "rejected"): RunEvent => ({
      type: "approval-decided",
      step: "b",
      decision,
      at: s(30),
      held: true,
    });
    const applied: RunEvent = { type: "decision-applied", step: "b", at: s(60) };

    it("the wait ends there, and the Step starts again only once that takes effect", () => {
      const run = examineRun([
        ...[...waiting, decided("rejected"), ...otherEnds, applied],
        ...[of("b", turn(1, 62)), of("b", ended(70)), of("b", output(70)), measuredAt("b", 70)],
        finished(70),
      ]);
      expect(run.visits[0]!.time).toEqual({
        totalMs: 70_000,
        startingMs: 2_000,
        modelMs: 18_000,
        toolsMs: 0,
        operatorMs: 0,
        pausedMs: 20_000,
        heldMs: 30_000,
        otherMs: 0,
      });
      // Waiting for the other path is neither the Step's work nor the Operator's wait.
      expect(costOfEvents(run, [0])).toMatchObject({ workMs: 20_000, waitMs: 20_000 });
      expect(costOfEvents(run, [7])).toEqual({ workMs: 0, waitMs: 20_000 });
    });

    it("an approval ends the Visit, and so does the Run's end before a decision takes effect", () => {
      const approved = examineRun([...waiting, decided("approved"), ...otherEnds, applied, finished(60)]);
      expect(approved.visits[0]!.time).toMatchObject({ totalMs: 30_000, pausedMs: 20_000, otherMs: 0 });
      const cancelled = examineRun([
        ...waiting,
        decided("rejected"),
        { type: "run-finished", status: "cancelled", at: s(50) },
      ]);
      expect(cancelled.visits[0]!.time).toMatchObject({ totalMs: 30_000, pausedMs: 20_000, otherMs: 0 });
      expect(cancelled.visits[0]!.time).not.toHaveProperty("heldMs");
    });
  });
});
