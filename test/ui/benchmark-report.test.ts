import { describe, expect, it } from "vitest";
import type { BenchmarkRunRecord, Comparison, TrialRecord } from "../../src/engine/index.js";
import { chipOf, headlineOf, notesOf, pauseOf, progressOf, setupOf } from "../../src/ui/benchmark-report-model.js";
import { when } from "../../src/ui/format.js";

const trial = (more: Partial<TrialRecord> = {}): TrialRecord => ({
  case: "a",
  side: "baseline",
  number: 1,
  status: "graded",
  grade: 1,
  ...more,
});

const run = (more: Partial<BenchmarkRunRecord> = {}): BenchmarkRunRecord => ({
  id: "r",
  benchmark: "answers",
  benchmarkCommit: "c",
  baseline: { workflowId: "writer", version: "v1" },
  candidate: { workflowId: "writer", version: "v2" },
  k: 5,
  margin: 0.05,
  concurrency: 2,
  keepTrialRepositories: false,
  status: "finished",
  startedAt: "2026-12-14T10:00:00.000Z",
  pid: 1,
  trials: [trial(), trial({ side: "candidate" })],
  ...more,
});

const comparison = (more: Partial<Comparison> = {}): Comparison => ({
  cases: 12,
  baseline: 0.55,
  candidate: 0.7,
  difference: 0.15,
  interval: [0.0401, 0.2599],
  verdict: "better",
  detectable: 0.23,
  ...more,
});

describe("the headline", () => {
  it("states both means, the difference and its interval in points, and the verdict", () => {
    expect(headlineOf(run({ comparison: comparison() }))).toEqual({
      verdict: "better",
      label: "Better",
      detail: "The candidate is better than the baseline by more than the 5-point margin.",
      baseline: "55%",
      candidate: "70%",
      difference: "+15 points",
      interval: "95% interval +4 to +26 points",
    });
  });

  it("words each verdict", () => {
    const said = (more: Partial<Comparison>) => {
      const { label, detail } = headlineOf(run({ comparison: comparison(more) }))!;
      return [label, detail];
    };
    expect(said({ verdict: "better-within-margin" })).toEqual([
      "Better, but not by the margin",
      "The candidate is better than the baseline, but not proven to be by the 5-point margin.",
    ]);
    expect(said({ verdict: "worse" })).toEqual(["Worse", "The candidate is worse than the baseline."]);
    expect(said({ verdict: "no-meaningful-difference" })).toEqual([
      "No meaningful difference",
      "Any difference is within the 5-point margin either way.",
    ]);
    expect(said({ verdict: "cant-tell", casesNeeded: 42 })).toEqual([
      "Can't tell",
      "About 42 Benchmark Cases (30 more) would likely settle it.",
    ]);
  });

  it("says what is missing when there is no interval or nothing to compare", () => {
    const one = headlineOf(
      run({ comparison: comparison({ cases: 1, interval: undefined, verdict: "cant-tell", difference: -0.125 }) }),
    )!;
    expect(one.detail).toBe("At least 2 Benchmark Cases graded on both sides are needed.");
    expect(one.difference).toBe("-12.5 points");
    expect(one.interval).toBeUndefined();

    const none = headlineOf(
      run({ comparison: { cases: 0, verdict: "cant-tell", detectable: 0.3 } satisfies Comparison }),
    )!;
    expect([none.baseline, none.candidate, none.difference]).toEqual([undefined, undefined, undefined]);
  });

  it("is absent until the Benchmark Run has a comparison", () => {
    expect(headlineOf(run({ status: "running" }))).toBeUndefined();
  });
});

it("counts the Trials done, running and waiting", () => {
  const trials = [
    trial(),
    trial({ status: "ungraded" }),
    trial({ status: "running" }),
    trial({ status: "waiting" }),
    trial({ status: "waiting" }),
  ];

  expect(progressOf(run({ trials }))).toBe("2 of 5 Trials done · 1 running · 2 waiting");
  expect(progressOf(run())).toBe("2 of 2 Trials done");
});

it("shows the verdict in history, or how far a Benchmark Run got", () => {
  expect(chipOf(run({ comparison: comparison() }))).toEqual({ status: "better", label: "Better" });
  expect(chipOf(run({ status: "running" }))).toEqual({ status: "running", label: "Running" });
  expect(chipOf(run({ status: "failed" }))).toEqual({ status: "failed", label: "Failed" });
});

it("always notes how Trials differ from Runs, and names what weakens the verdict", () => {
  const unattended = [
    "Operator Questions in Trials went unanswered.",
    "Approval Guards were approved automatically.",
    "Trials had no git history.",
  ];
  expect(notesOf(run())).toEqual(unattended);

  const notes = notesOf(
    run({
      suspect: ["a", "b"],
      unreferenced: ["c"],
      trials: [trial({ status: "ungraded", errorKind: "infrastructure", grade: undefined })],
    }),
  );
  expect(notes).toEqual([
    "Suspect Benchmark Cases, failed by every Trial on both sides: a, b. Check them before blaming a Workflow.",
    "1 Trial failed for an infrastructure reason, twice, and has no grade.",
    "Without a reference, so nothing shows they can be solved: c.",
    ...unattended,
  ]);
});

it("says before the start how many Trials will run and the smallest effect they can detect", () => {
  expect(setupOf(16, 5)).toBe("160 Trials. The smallest effect this can likely detect is about 20 points.");
  expect(setupOf(1, 1)).toBe("2 Trials. One Benchmark Case can't give a verdict: add more.");
});

it("says that a Benchmark Run is paused, why, and when it goes on", () => {
  const reason = "5-hour limit reached";
  const at = "2026-12-14T15:00:00.000Z";
  const paused = (resetsAt?: string) =>
    run({ status: "running", pause: { reason, ...(resetsAt ? { resetsAt } : {}), resumesAt: at } });

  expect(pauseOf(paused(at))).toBe(
    `Paused at a subscription limit: 5-hour limit reached. It goes on at the reset time, ${when(at)}.`,
  );
  expect(pauseOf(paused())).toBe(
    `Paused at a subscription limit: 5-hour limit reached. No reset time was given: it tries again at ${when(at)}.`,
  );
  expect(pauseOf(run())).toBeUndefined();
  expect(chipOf(paused())).toEqual({ status: "paused", label: "Paused" });
});

it("says why a Benchmark Run stopped early, first among the validity notes", () => {
  const trials = [trial(), trial({ status: "not-run", grade: undefined })];

  expect(progressOf(run({ trials }))).toBe("1 of 2 Trials done · 1 not run");
  expect(notesOf(run({ trials, stopped: "operator" }))[0]).toBe(
    "You stopped it early: the verdict covers only the completed Trials.",
  );
  expect(notesOf(run({ trials, stopped: "budget", budget: 0.5, spentUsd: 0.8 }))[0]).toBe(
    "It stopped early, having spent $0.80 of its $0.50 budget: the verdict covers only the completed Trials.",
  );
  expect(chipOf(run({ status: "running", stopped: "operator" }))).toEqual({ status: "running", label: "Stopping" });
});
