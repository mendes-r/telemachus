import { describe, expect, it } from "vitest";
import { compare, detectableEffect, type CaseGrades } from "../../src/engine/verdict.js";

/** Grades of one Case from the number of passes each side had, of `k` Trials. */
const passes = (id: string, baseline: number, candidate: number, k = 5): CaseGrades => ({
  case: id,
  baseline: Array.from({ length: k }, (_, i) => (i < baseline ? 1 : 0)),
  candidate: Array.from({ length: k }, (_, i) => (i < candidate ? 1 : 0)),
});

/** docs/research/workflow-benchmarking.md §2.3: 12 Cases, K = 5. */
const A = [4, 3, 3, 5, 1, 2, 1, 4, 2, 4, 1, 3];
const B = [5, 4, 3, 5, 2, 4, 1, 5, 3, 3, 2, 5];
const WORKED = A.map((a, i) => passes(`c${i}`, a, B[i]!));

/** Cases whose per-Case difference, in points of 10 Trials, is each of `tenths`. */
const differing = (...tenths: number[]) => tenths.map((d, i) => passes(`c${i}`, 5, 5 + d, 10));

describe("the research note's worked example", () => {
  it("gives each side's mean, the paired difference, its interval and 'better' with no margin", () => {
    const result = compare(WORKED, { margin: 0, k: 5 });

    expect(result.cases).toBe(12);
    expect(result.baseline).toBeCloseTo(0.55, 10);
    expect(result.candidate).toBeCloseTo(0.7, 10);
    expect(result.difference).toBeCloseTo(0.15, 10);
    expect(result.interval![0]).toBeCloseTo(0.04, 3);
    expect(result.interval![1]).toBeCloseTo(0.26, 3);
    expect(result.verdict).toBe("better");
  });

  it("is 'better, but not by the margin' at a 5-point margin", () => {
    expect(compare(WORKED, { margin: 0.05, k: 5 }).verdict).toBe("better-within-margin");
  });
});

it("says 'worse' when the whole interval is below 0", () => {
  expect(compare(differing(-3, -2, -3, -4), { margin: 0.05, k: 10 }).verdict).toBe("worse");
});

it("says 'no meaningful difference' when the whole interval is within the margin either way", () => {
  // Differences 1, -1, 0, 0 tenths: mean 0, interval about ±13 points.
  expect(compare(differing(1, -1, 0, 0), { margin: 0.2, k: 10 }).verdict).toBe("no-meaningful-difference");
});

it("says 'can't tell' otherwise, with how many Cases would likely settle it", () => {
  // Differences 3, -1, 3, -1 tenths: mean 0.1, sd 0.2309, so n = ceil((2.8 * 0.2309 / 0.1)²) = 42.
  const result = compare(differing(3, -1, 3, -1), { margin: 0.05, k: 10 });

  expect(result.verdict).toBe("cant-tell");
  expect(result.casesNeeded).toBe(42);
});

it("needs a Case more at least, and names no number when no amount of Cases would settle it", () => {
  expect(compare(differing(1, -1), { margin: 0, k: 10 }).casesNeeded).toBeUndefined();
});

it("can't tell anything from a single Case: no spread, no interval", () => {
  const result = compare([passes("only", 0, 5)], { margin: 0.05, k: 5 });

  expect(result).toMatchObject({ cases: 1, baseline: 0, candidate: 1, difference: 1, verdict: "cant-tell" });
  expect(result.interval).toBeUndefined();
  expect(result.casesNeeded).toBeUndefined();
});

it("has an interval of no width when every Case differs by the same amount", () => {
  const better = compare(differing(2, 2, 2), { margin: 0.05, k: 10 });
  expect(better.interval).toEqual([0.2, 0.2]);
  expect(better.verdict).toBe("better");
  // Exactly the margin is not above it.
  expect(compare(differing(2, 2, 2), { margin: 0.2, k: 10 }).verdict).toBe("better-within-margin");
  expect(compare(differing(0, 0, 0), { margin: 0.05, k: 10 }).verdict).toBe("no-meaningful-difference");
});

it("averages scores between 0 and 1", () => {
  const result = compare(
    [
      { case: "a", baseline: [0.25, 0.75], candidate: [1, 0.5] },
      { case: "b", baseline: [0, 0], candidate: [0.5, 0] },
    ],
    { margin: 0.05, k: 2 },
  );

  expect(result.baseline).toBe(0.25);
  expect(result.candidate).toBe(0.5);
  expect(result.difference).toBe(0.25);
});

it("pairs only the Cases graded on both sides, and compares nothing when there are none", () => {
  const half = { case: "half", baseline: [1], candidate: [] };

  expect(compare([half, passes("whole", 5, 0)], { margin: 0.05, k: 5 })).toMatchObject({ cases: 1, difference: -1 });
  const none = compare([half], { margin: 0.05, k: 5 });
  expect(none).toMatchObject({ cases: 0, verdict: "cant-tell" });
  expect(none.difference).toBeUndefined();
});

it("takes Student's t past 30 Cases too", () => {
  // 41 Cases, t(40) = 2.021. Differences alternate 1 and -1 tenths around 0, and one is 0: sd = 0.1.
  const result = compare(differing(...Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : -1)), 0), {
    margin: 0.05,
    k: 10,
  });

  expect(result.interval![1]).toBeCloseTo((2.021 * 0.1) / Math.sqrt(41), 4);
});

// The note's power table, at ω² = 0.02 and σ² = 0.15: 16 Cases at K = 5 detect 20 points, 63 at K = 5 detect 10.
it("states the smallest effect a number of Cases and K can detect", () => {
  expect(detectableEffect(16, 5)).toBeCloseTo(0.2, 2);
  expect(detectableEffect(63, 5)).toBeCloseTo(0.1, 2);
  expect(detectableEffect(63, 1)).toBeCloseTo(0.2, 2);
  expect(compare(WORKED, { margin: 0.05, k: 5 }).detectable).toBe(detectableEffect(12, 5));
});
