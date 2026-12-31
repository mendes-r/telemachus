import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { durationOf, emptyMeasure, measurementsOf } from "../../src/engine/measurements.js";

/** A time so many seconds into the Run. */
const s = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
const started = (step: string, at: number): RunEvent => ({ type: "step-started", step, at: s(at) });
/** What a visit had worked and waited, in seconds, when it was measured. */
const measured = (step: string, at: number, worked: number, waited = 0, more = {}): RunEvent => ({
  type: "step-measured",
  step,
  measure: { ...emptyMeasure(), latencyMs: worked * 1000, waitedMs: waited * 1000, visits: 1 },
  at: s(at),
  ...more,
});
const answered = (step: string, from: number, to: number): RunEvent => ({
  type: "question-answered",
  step,
  attempt: 1,
  question: "Which?",
  answer: "This",
  outcome: "answered",
  askedAt: s(from),
  waitedMs: (to - from) * 1000,
  questionId: `${step}${from}`,
});
const seconds = (events: RunEvent[]) => {
  const measurements = measurementsOf(events);
  return { elapsed: measurements.elapsedMs! / 1000, sum: measurements.total.latencyMs / 1000 };
};

describe("the elapsed time of a Run", () => {
  it("counts the time that Steps overlapped once", () => {
    const events = [
      started("a", 0),
      measured("a", 10, 10),
      started("b", 10),
      started("c", 10),
      measured("b", 30, 20),
      measured("c", 40, 30),
      started("d", 40),
      measured("d", 45, 5),
    ];
    expect(seconds(events)).toEqual({ elapsed: 45, sum: 65 });
  });

  it("leaves out an answer waited for, unless another Step was working meanwhile", () => {
    // b asks from 5 to 50; c works until 20.
    const events = [
      started("b", 0),
      started("c", 0),
      measured("c", 20, 20),
      answered("b", 5, 50),
      measured("b", 60, 15, 45),
    ];
    expect(seconds(events)).toEqual({ elapsed: 30, sum: 35 });
  });

  it("leaves out the wait at a pause, and does not take the other path's work for it", () => {
    const events: RunEvent[] = [
      started("b", 0),
      started("c", 0),
      measured("b", 10, 10),
      { type: "run-paused", kind: "approval", step: "b", reason: "r", output: "o", at: s(10) },
      measured("c", 30, 30),
      // The decision takes effect 5 s after it was made: b goes to work at 105.
      { type: "approval-decided", step: "b", decision: "rejected", at: s(100) },
      measured("b", 112, 17),
    ];
    expect(seconds(events)).toEqual({ elapsed: 37, sum: 47 });
  });

  it("is what the Steps worked when none overlapped, however long lay between them", () => {
    const events = [started("a", 0), measured("a", 9, 7), started("b", 15), measured("b", 20, 4)];
    expect(seconds(events)).toEqual({ elapsed: 11, sum: 11 });
  });

  it("counts a Step that another path's failure stopped", () => {
    const events = [
      started("b", 0),
      started("c", 1),
      measured("c", 10, 9, 0, { stopped: true }),
      measured("b", 10, 10, 0, { failed: true }),
    ];
    expect(seconds(events)).toEqual({ elapsed: 10, sum: 19 });
  });

  it("is 0, not unknown, when a Step took no time", () => {
    expect(measurementsOf([started("a", 0), measured("a", 0, 0)]).elapsedMs).toBe(0);
  });

  it("is not known when a measurement has no time, and the sum then stands for it", () => {
    const { at: _, ...untimed } = measured("a", 10, 10) as Extract<RunEvent, { type: "step-measured" }>;
    const old = measurementsOf([started("a", 0), untimed, started("b", 10), measured("b", 12, 2)]);
    expect(old).not.toHaveProperty("elapsedMs");
    expect(durationOf(old)).toBe(12_000);
    expect(measurementsOf([])).not.toHaveProperty("elapsedMs");
  });
});
