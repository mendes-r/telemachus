import { describe, expect, it } from "vitest";
import { emptyMeasure, type Measure, type Measurements } from "../../src/engine/measurements.js";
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

describe("the win score", () => {
  // By hand, Trial i against Trial i: case a wins, ties, loses, wins (+1/4); case b loses, loses (-1); c wins twice (+1).
  const mixed: CaseGrades[] = [
    { case: "a", baseline: [0, 1, 1, 0.25], candidate: [1, 1, 0, 0.5] },
    { case: "b", baseline: [1, 1], candidate: [0, 0] },
    { case: "c", baseline: [0.2, 0.2], candidate: [0.3, 0.9] },
  ];

  it("scores each pair +1, 0 or -1 by the higher grade, averages per Case, then over the Cases", () => {
    const { wins } = compare(mixed, { margin: 0.1, k: 4 });

    expect(wins!.pairs).toBe(8);
    expect(wins!.score).toBeCloseTo(1 / 12, 9);
    // Shares are averaged per Case too, so that won less lost is the score.
    expect(wins!.won).toBeCloseTo((0.5 + 0 + 1) / 3, 9);
    expect(wins!.lost).toBeCloseTo((0.25 + 1 + 0) / 3, 9);
    expect(wins!.tied).toBeCloseTo(0.25 / 3, 9);
    // Per-Case averages 0.25, -1 and 1: sd 1.0104, SE 0.5833, t(2) = 4.303.
    expect(wins!.interval![0]).toBeCloseTo(1 / 12 - 4.303 * 0.58333, 3);
    expect(wins!.interval![1]).toBeCloseTo(1 / 12 + 4.303 * 0.58333, 3);
  });

  it("leaves out a Trial without a graded partner, at its place or past the other side's last", () => {
    const { wins, cases } = compare(
      [
        // Trial 1 and Trial 3 have no partner; Trial 2 is the only pair, and Trial 4 has none past the end.
        { case: "a", baseline: [undefined, 0, 1], candidate: [1, 1, undefined, 1] },
        // Graded on both sides, yet no pair: it has no part in the win score.
        { case: "b", baseline: [1, undefined], candidate: [undefined, 0] },
      ],
      { margin: 0.1, k: 4 },
    );

    expect(cases).toBe(1);
    expect(wins).toMatchObject({ pairs: 1, score: 1, won: 1, lost: 0, tied: 0 });
  });

  it("keeps the mean grades of every graded Trial beside it", () => {
    const result = compare([{ case: "a", baseline: [undefined, 0, 1], candidate: [1, 1, 1] }], {
      margin: 0.1,
      k: 3,
    });

    expect(result).toMatchObject({ baseline: 0.5, candidate: 1, difference: 0.5 });
    expect(result.wins!.score).toBe(0.5);
  });

  it("decides the verdict on who wins, not on by how much", () => {
    // The candidate is a hair higher in every pair.
    const hair = ["a", "b", "c", "d", "e", "f"].map((id) => ({ case: id, baseline: [0.5], candidate: [0.51] }));

    const result = compare(hair, { margin: 0.1, k: 1 });

    expect(result.verdict).toBe("better");
    expect(result.difference).toBeCloseTo(0.01, 9);
    expect(result.wins!.score).toBe(1);
  });
});

describe("the sign-flip permutation test", () => {
  const pValue = (grades: CaseGrades[]) => compare(grades, { margin: 0.1, k: 2 }).wins!.pValue;

  // Per-Case averages 1, 0.5 and -0.5, sum 1. The 8 ways to sign them sum to 2, 1, 1, 0, 0, -1, -1 and -2: 6 of them
  // are as far from 0 as 1 is. A Case that only ties adds nothing either way.
  it("is the share of the 2^N sign patterns that are as far from 0 as the Cases' sum", () => {
    expect(
      pValue([
        { case: "a", baseline: [0, 0], candidate: [1, 1] },
        { case: "b", baseline: [0, 1], candidate: [1, 1] },
        { case: "c", baseline: [1, 0], candidate: [0, 0] },
        { case: "d", baseline: [1, 1], candidate: [1, 1] },
      ]),
    ).toBe(6 / 8);
  });

  // Averages 1 (of 2 pairs), 1 (of 1) and -1/3 (of 3), sum 5/3. The 8 sums are ±7/3, ±5/3 and twice ±1/3.
  it("counts Cases of unequal Trial counts exactly", () => {
    expect(
      pValue([
        { case: "a", baseline: [0, 0], candidate: [1, 1] },
        { case: "b", baseline: [0, undefined], candidate: [1, 1] },
        { case: "c", baseline: [1, 1, 0], candidate: [0, 1, 0] },
      ]),
    ).toBe(4 / 8);
  });

  // With every Case won, only all plus and all minus are as far: 2 of 2^N.
  it("can't go below 2 in 2^N, so 6 Cases are the fewest that reach 0.05", () => {
    expect(pValue(differing(2, 2, 2, 2, 2))).toBe(2 / 32);
    expect(pValue(differing(2, 2, 2, 2, 2, 2))).toBe(2 / 64);
  });

  it("is 1 when every pair ties", () => {
    expect(pValue(differing(0, 0, 0))).toBe(1);
  });

  // 200 Cases of 1 to 10 pairs: far past what could be enumerated.
  it("stays exact and quick over many Cases", () => {
    const won = Array.from({ length: 200 }, (_, i) => passes(`c${i}`, 0, 1, 1 + (i % 10)));

    expect(pValue(won)).toBeLessThan(1e-20);
  });

  it("is beside the verdict and does not change it", () => {
    const result = compare(differing(2, 2, 2), { margin: 0.05, k: 10 });

    expect(result.verdict).toBe("better");
    expect(result.wins!.pValue).toBe(0.25);
  });
});

describe("the research note's worked example", () => {
  it("gives each side's mean, the paired difference, its interval and 'better' with no margin", () => {
    const result = compare(WORKED, { margin: 0, k: 5 });

    expect(result.cases).toBe(12);
    expect(result.baseline).toBeCloseTo(0.55, 10);
    expect(result.candidate).toBeCloseTo(0.7, 10);
    expect(result.difference).toBeCloseTo(0.15, 10);
    expect(result.interval![0]).toBeCloseTo(0.04, 3);
    expect(result.interval![1]).toBeCloseTo(0.26, 3);
    expect(result.wins!.score).toBeCloseTo(0.15, 10);
    expect(result.wins!.interval).toEqual(result.interval);
    // The note's exact figure over 4,096 patterns.
    expect(result.wins!.pValue).toBeCloseTo(0.031, 3);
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
  expect(result.wins).toMatchObject({ pairs: 5, score: 1 });
  expect(result.wins!.interval).toBeUndefined();
  expect(result.wins!.pValue).toBeUndefined();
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

it("averages scores between 0 and 1 in the mean grades", () => {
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
  expect(none.wins).toBeUndefined();
});

it("takes Student's t past 30 Cases too", () => {
  // 41 Cases, t(40) = 2.021. Differences alternate 1 and -1 tenths around 0, and one is 0: sd = 0.1.
  const result = compare(differing(...Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : -1)), 0), {
    margin: 0.05,
    k: 10,
  });

  expect(result.interval![1]).toBeCloseTo((2.021 * 0.1) / Math.sqrt(41), 4);
});

// By hand, at a variance of 0.05 between Cases and 0.5 for one pair: 2.8 * sqrt((0.05 + 0.5 / K) / N).
it("states the smallest win score a number of Cases and K can detect", () => {
  expect(detectableEffect(12, 5)).toBeCloseTo(2.8 * Math.sqrt(0.15 / 12), 9);
  expect(detectableEffect(100, 1)).toBeCloseTo(2.8 * Math.sqrt(0.55 / 100), 9);
  expect(compare(WORKED, { margin: 0.05, k: 5 }).detectable).toBe(detectableEffect(12, 5));
});

describe("pass^k and pass@k", () => {
  // The research note's worked example, at k = 3: pass^3 is 0.21 and 0.425, pass@3 is 0.88 and 0.95.
  it("says for each side how often 3 Trials of a Case all pass, and how often any does", () => {
    const { reliability } = compare(WORKED, { margin: 0.05, k: 5 });

    expect(reliability!.k).toBe(3);
    expect(reliability!.baseline.everyTime).toBeCloseTo(0.21, 2);
    expect(reliability!.candidate.everyTime).toBeCloseTo(0.425, 3);
    expect(reliability!.baseline.atLeastOnce).toBeCloseTo(0.88, 2);
    expect(reliability!.candidate.atLeastOnce).toBeCloseTo(0.95, 2);
  });

  // By hand, at k = 2. Case a, 3 Trials: 2 passes and 1. All of 2 drawn pass: 1/3 and 0; any passes: 1 and 2/3.
  // Case b, 2 Trials: none and both.
  it("goes by the Case with the fewest graded Trials", () => {
    const { reliability } = compare(
      [
        { case: "a", baseline: [1, 1, 0], candidate: [0, 0, 1] },
        { case: "b", baseline: [0, 0], candidate: [1, 1] },
      ],
      { margin: 0.05, k: 3 },
    );

    expect(reliability).toEqual({
      k: 2,
      baseline: { everyTime: expect.closeTo(1 / 6, 9), atLeastOnce: 0.5 },
      candidate: { everyTime: 0.5, atLeastOnce: expect.closeTo(5 / 6, 9) },
    });
  });

  it("is absent when a grade is a score, or when nothing is compared", () => {
    const scored = [{ case: "a", baseline: [1, 0.5], candidate: [1, 1] }];
    expect(compare(scored, { margin: 0.05, k: 2 }).reliability).toBeUndefined();
    expect(compare([], { margin: 0.05, k: 2 }).reliability).toBeUndefined();
  });
});

/** What one Run measured, as a single Step did all of it. A Run that called a model and cost nothing has no price. */
const measured = (more: Partial<Measure>): Measurements => {
  const total = { ...emptyMeasure(), inputTokens: 100, ...more };
  return { steps: { write: total }, total };
};

/** Cases that all pass, with what each side's one Run on each measured. */
const spent = (...cases: [Partial<Measure>, Partial<Measure>][]): CaseGrades[] =>
  cases.map(([baseline, candidate], i) => ({
    ...passes(`c${i}`, 1, 1, 1),
    measured: { baseline: [measured(baseline)], candidate: [measured(candidate)] },
  }));

const settings = { margin: 0.05, k: 1 };
const guardrail = (grades: CaseGrades[], measure: string, guardrails = {}) =>
  compare(grades, { ...settings, guardrails }).guardrails!.find((g) => g.measure === measure);

describe("guardrails", () => {
  // By hand: differences 2 and 4 Turns, mean 3, sd 1.4142, SE 1, t(1) = 12.706.
  it("gives each side's mean per Run, and the paired difference of the per-Case means with its interval", () => {
    const grades = spent([{ turns: 3 }, { turns: 5 }], [{ turns: 5 }, { turns: 9 }]);

    expect(guardrail(grades, "turns")).toEqual({
      measure: "turns",
      baseline: 4,
      candidate: 7,
      difference: 3,
      interval: [expect.closeTo(-9.706, 6), expect.closeTo(15.706, 6)],
    });
  });

  it("averages a Case's Runs first, whatever their grades", () => {
    const grades: CaseGrades[] = [
      {
        case: "a",
        baseline: [0, 1],
        candidate: [1],
        measured: {
          baseline: [measured({ visits: 1 }), measured({ visits: 5 })],
          candidate: [measured({ visits: 2 })],
        },
      },
    ];

    expect(guardrail(grades, "visits")).toMatchObject({ baseline: 3, candidate: 2, difference: -1 });
    expect(guardrail(grades, "visits")!.interval).toBeUndefined();
  });

  it("keeps the units of cost apart, and has no row for one that nothing was spent in", () => {
    const rows = compare(spent([{ estimatedCostUsd: 1 }, { estimatedCostUsd: 2 }]), settings).guardrails!;

    expect(rows.map((g) => g.measure)).toEqual(["estimatedCostUsd", "turns", "latencyMs", "visits"]);
  });

  it("compares nothing across units, and says which side has a figure in each", () => {
    const grades = spent([{ costUsd: 1 }, { credits: 2 }]);

    expect(guardrail(grades, "costUsd", { cost: 0 })).toEqual({ measure: "costUsd", limit: 0, baseline: 1 });
    expect(guardrail(grades, "credits", { cost: 0 })).toEqual({ measure: "credits", limit: 0, candidate: 2 });
  });

  // Telemachus knows no price for some models, and counts such a Run as 0.
  it("gives no cost at all when a Run called a model and no cost was counted for it", () => {
    const result = compare(spent([{}, { costUsd: 1 }]), { ...settings, guardrails: { cost: 0.1 } });

    expect(result.costUnknown).toBe(true);
    expect(result.guardrails!.map((g) => g.measure)).toEqual(["turns", "latencyMs", "visits"]);
  });

  it("takes a Run's elapsed time for its duration, and the sum of its Steps' times where it has none", () => {
    const [grades] = spent([{ latencyMs: 1000 }, { latencyMs: 1800 }]);
    grades!.measured!.candidate[0]!.elapsedMs = 900;

    expect(guardrail([grades!], "latencyMs", { duration: 0 })).toEqual({
      measure: "latencyMs",
      limit: 0,
      baseline: 1000,
      candidate: 900,
      difference: -100,
      broken: false,
    });
  });

  it("is broken by a candidate whose mean is more than the limit above the baseline's", () => {
    const grades = spent([{ latencyMs: 1000 }, { latencyMs: 1200 }]);
    const broken = (duration: number) => guardrail(grades, "latencyMs", { duration })!.broken;

    expect(broken(0.1)).toBe(true);
    // Exactly the limit is within it.
    expect(broken(0.2)).toBe(false);
    expect(guardrail(grades, "latencyMs")!.broken).toBeUndefined();
    expect(guardrail(grades, "turns", { duration: 0 })!.limit).toBeUndefined();
  });

  it("is absent when no Run was measured", () => {
    expect(compare([passes("a", 1, 1, 1)], settings).guardrails).toBeUndefined();
  });
});
