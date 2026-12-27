/**
 * The statistics of a Measurement: what its grades say about the candidate against the baseline. Pure, so the UI uses
 * it too. The formulas are in docs/research/workflow-benchmarking.md §2 and docs/research/llm-judge-panels.md §4.
 *
 * The verdict rests on the win score: from -1 to 1, the share of pairs of Trials the candidate won less the share it
 * lost, so 0.1, a margin's default, is 10 more pairs out of 100. Mean grades, on their own scale from 0 to 1, are kept
 * beside it.
 */

import { COST_UNITS, costUncounted, durationOf, type Measure, type Measurements } from "./measurements.js";

export type Verdict = "better" | "better-within-margin" | "worse" | "no-meaningful-difference" | "cant-tell";

/** The grades of one Benchmark Case's Trials, by side. */
export interface CaseGrades {
  case: string;
  /** In planned order, so that Trial i of one side is paired with Trial i of the other; `undefined` without a grade. */
  baseline: (number | undefined)[];
  candidate: (number | undefined)[];
  /** What each graded Trial's Run measured, for the guardrails. */
  measured?: { baseline: Measurements[]; candidate: Measurements[] };
}

/** A Case's grades without the Trials that have none. */
type GradedCase = CaseGrades & { baseline: number[]; candidate: number[] };

/** What the Designer may put a limit on. Cost is one limit, held against each unit of cost by itself. */
export type GuardrailName = "cost" | "turns" | "duration" | "visits";
/** The most the candidate may be above the baseline, as a share of the baseline: 0.2 is 20% more. */
export type GuardrailLimits = Partial<Record<GuardrailName, number>>;

/** `latencyMs`, a stored name, is the Run's duration: see `durationOf`. */
export type GuardrailMeasure = (typeof COST_UNITS)[number] | "turns" | "latencyMs" | "visits";

/** One measurement of both sides' Runs, failed Trials included. */
export interface Guardrail {
  measure: GuardrailMeasure;
  /** The mean per Run. A unit of cost that only one side spent in has only that side's. */
  baseline?: number;
  candidate?: number;
  /** The paired mean difference, candidate less baseline, with its 95% interval from 2 Cases on. */
  difference?: number;
  interval?: [number, number];
  /** The limit set on it, and whether the candidate's mean is above it. Not said without a difference. */
  limit?: number;
  broken?: boolean;
}

/** How often the candidate's Trial beat the baseline's on the same Case, over the Cases with a graded pair. */
export interface Wins {
  /** The pairs of Trials with a grade on both sides. */
  pairs: number;
  /** The shares of the pairs the candidate won, lost and tied, averaged per Case and then over the Cases. */
  won: number;
  lost: number;
  tied: number;
  /** The win score: `won` less `lost`. */
  score: number;
  /** The score's 95% interval, and the two-sided p of the sign-flip permutation test. Absent for fewer than 2 Cases. */
  interval?: [number, number];
  pValue?: number;
}

export interface Comparison {
  /** The Cases with a graded pair of Trials: only they are compared. */
  cases: number;
  /**
   * What the verdict rests on. Absent when there is no pair, and in a Measurement recorded before the win score,
   * whose verdict rests on `difference`.
   */
  wins?: Wins;
  /** The mean grade of each side over the Cases graded on both. Absent, with the difference, when there are none. */
  baseline?: number;
  candidate?: number;
  /** The paired mean difference of grades, candidate less baseline. */
  difference?: number;
  /** The difference's 95% interval. Absent for fewer than 2 Cases, which have no spread. */
  interval?: [number, number];
  verdict: Verdict;
  /** The smallest win score this many Cases and K could be expected to detect, as assumed before any was run. */
  detectable: number;
  /** For "can't tell": about how many Cases would likely settle it, going by the spread just measured. */
  casesNeeded?: number;
  /** pass^k and pass@k of each side. Only when every grade compared is a pass or a fail. */
  reliability?: Reliability;
  /** Absent when no compared Run was measured. */
  guardrails?: Guardrail[];
  /** A Run called a model and no cost was counted for it, so no cost is given: 0 would be no real figure. */
  costUnknown?: true;
}

export interface SideReliability {
  /** pass^k: how often k Trials of a Case all pass, averaged over the Cases. */
  everyTime: number;
  /** pass@k: how often at least one of k Trials of a Case passes. */
  atLeastOnce: number;
}

export interface Reliability {
  k: number;
  baseline: SideReliability;
  candidate: SideReliability;
}

/** Student's t at 97.5%, for 1 to 30 degrees of freedom. */
const T = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11,
  2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];
const Z = 1.959964;
function studentT(df: number): number {
  // Past the table, the first terms of the expansion around the normal quantile are exact to 4 places.
  return T[df - 1] ?? Z + (Z ** 3 + Z) / (4 * df) + (5 * Z ** 5 + 16 * Z ** 3 + 3 * Z) / (96 * df ** 2);
}

/** z(α/2) + z(β), at α = 0.05 and 80% power. */
const POWER = 2.8;
/**
 * What is assumed of the win score before anything is measured: the variance across Cases of the true score (ω²), the
 * higher of the research note's two, and the variance of one pair of Trials. 0.5 is the most a pair of pass/fail Trials
 * can vary (both sides passing half the time). Scores that seldom tie can vary up to 1, and then less can be detected
 * than this says.
 */
const BETWEEN_CASES = 0.05;
const PAIR_VARIANCE = 0.5;

/** The smallest win score this many Cases and K could be expected to tell from 0. */
export const detectableEffect = (cases: number, k: number): number =>
  POWER * Math.sqrt((BETWEEN_CASES + PAIR_VARIANCE / k) / cases);

/** Takes floating-point noise off a sum, so that a difference exactly at a limit is at it. */
const clean = (n: number) => Math.round(n * 1e10) / 1e10;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * The mean difference of values paired by Case, candidate less baseline, and its 95% interval: Student's t on the
 * per-Case differences. No interval for fewer than 2 Cases, which have no spread.
 */
function pairedOn(baseline: number[], candidate: number[]) {
  const n = baseline.length;
  const differences = baseline.map((b, i) => candidate[i]! - b);
  const difference = clean(mean(differences));
  if (n < 2) return { difference, sd: 0, interval: undefined };
  const sd = clean(Math.sqrt(differences.reduce((sum, d) => sum + (d - difference) ** 2, 0) / (n - 1)));
  const half = (studentT(n - 1) * sd) / Math.sqrt(n);
  const interval: [number, number] = [clean(difference - half), clean(difference + half)];
  return { difference, sd, interval };
}

/** The finest grid the permutation test counts on: 2520 is exact for Cases of up to 10 pairs each. */
const FINEST = 2520;
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The exact sign-flip permutation test: were the candidate no different, each Case's score would as likely have the
 * other sign. The share of the 2^N ways to sign them whose sum is as far from 0 as the sum measured. The sums are
 * counted up on a grid of whole numbers rather than one pattern at a time, so the work grows with N², not 2^N. Cases of
 * more than 10 pairs may be rounded to the grid's 1/2520.
 */
function signFlip(scores: { sum: number; pairs: number }[]): number {
  const grid = scores.reduce((g, { pairs }) => Math.min(FINEST, (g / gcd(g, pairs)) * pairs), 1);
  const values = scores.map(({ sum, pairs }) => Math.sign(sum) * Math.round((Math.abs(sum) * grid) / pairs));
  const observed = Math.abs(values.reduce((a, b) => a + b, 0));
  const flipped = values.map(Math.abs).filter((v) => v > 0);
  const total = flipped.reduce((a, b) => a + b, 0);
  // The chance of each sum, at its place from -total.
  let chances = new Float64Array(2 * total + 1);
  chances[total] = 1;
  let reach = 0;
  for (const value of flipped) {
    const next = new Float64Array(chances.length);
    for (let at = total - reach; at <= total + reach; at++) {
      const half = chances[at]! / 2;
      next[at - value]! += half;
      next[at + value]! += half;
    }
    chances = next;
    reach += value;
  }
  return chances.reduce((p, chance, at) => (Math.abs(at - total) >= observed ? p + chance : p), 0);
}

/** Each Case's pairs of graded Trials, scored +1 when the candidate's grade is higher, -1 when lower and 0 when equal. */
function pairsOf({ baseline, candidate }: CaseGrades): number[] {
  return baseline.flatMap((b, i) => {
    const c = candidate[i];
    return b === undefined || c === undefined ? [] : [Math.sign(c - b)];
  });
}

function winsOf(cases: number[][]): Wins {
  const share = (score: number) => clean(mean(cases.map((c) => c.filter((s) => s === score).length / c.length)));
  const sums = cases.map((c) => ({ sum: c.reduce((a, b) => a + b, 0), pairs: c.length }));
  const { difference: score, interval } = pairedOn(
    cases.map(() => 0),
    sums.map(({ sum, pairs }) => sum / pairs),
  );
  return {
    pairs: cases.reduce((n, c) => n + c.length, 0),
    won: share(1),
    lost: share(-1),
    tied: share(0),
    score,
    ...(interval ? { interval, pValue: signFlip(sums) } : {}),
  };
}

function verdictOf(difference: number, interval: [number, number], margin: number): Verdict {
  const [low, high] = interval;
  if (low > margin) return "better";
  if (low > 0) return "better-within-margin";
  if (high < 0) return "worse";
  if (low >= -margin && high <= margin) return "no-meaningful-difference";
  return "cant-tell";
}

/** The k of pass^k and pass@k, when every Case has that many graded Trials: that of the research note's example. */
const RELIABILITY_K = 3;

/** How likely `k` Trials drawn from `n`, of which `passed` passed, are all passes: C(passed, k) / C(n, k). */
const allOf = (passed: number, n: number, k: number) =>
  Array.from({ length: k }, (_, i) => Math.max(0, passed - i) / (n - i)).reduce((a, b) => a * b, 1);

function reliabilityOf(paired: GradedCase[]): Reliability | undefined {
  const sides = paired.flatMap((c) => [c.baseline, c.candidate]);
  if (sides.length === 0 || sides.some((grades) => grades.some((g) => g !== 0 && g !== 1))) return undefined;
  const k = Math.min(RELIABILITY_K, ...sides.map((grades) => grades.length));
  const of = (cases: number[][]): SideReliability => {
    const counted = cases.map((grades) => ({ passed: grades.filter((g) => g === 1).length, n: grades.length }));
    return {
      everyTime: clean(mean(counted.map(({ passed, n }) => allOf(passed, n, k)))),
      atLeastOnce: clean(mean(counted.map(({ passed, n }) => 1 - allOf(n - passed, n, k)))),
    };
  };
  return { k, baseline: of(paired.map((c) => c.baseline)), candidate: of(paired.map((c) => c.candidate)) };
}

/** The names a limit goes by, per measurement. */
const limitName = (measure: GuardrailMeasure): GuardrailName =>
  measure === "turns" || measure === "visits" ? measure : measure === "latencyMs" ? "duration" : "cost";

/** Whether any Step of a Run used a model that no cost was counted for. */
const unpriced = ({ steps }: Measurements) => Object.values(steps).some(costUncounted);

function guardrailsOf(paired: GradedCase[], limits: GuardrailLimits) {
  const cases = paired.flatMap(({ measured }) =>
    measured && measured.baseline.length > 0 && measured.candidate.length > 0 ? [measured] : [],
  );
  if (cases.length === 0) return {};
  const costUnknown = cases.some((c) => [...c.baseline, ...c.candidate].some(unpriced));
  const measures: GuardrailMeasure[] = [...(costUnknown ? [] : COST_UNITS), "turns", "latencyMs", "visits"];
  const guardrails = measures.flatMap((measure): Guardrail[] => {
    // A Run recorded before a measurement existed doesn't have it.
    const ofRun = (r: Measurements) =>
      measure === "latencyMs" ? durationOf(r) : ((r.total as Partial<Measure>)[measure] ?? 0);
    const perCase = (runs: Measurements[]) => mean(runs.map(ofRun));
    const baseline = cases.map((c) => perCase(c.baseline));
    const candidate = cases.map((c) => perCase(c.candidate));
    const isCost = limitName(measure) === "cost";
    const spent = { baseline: baseline.some((v) => v > 0), candidate: candidate.some((v) => v > 0) };
    if (isCost && !spent.baseline && !spent.candidate) return [];
    const limit = limits[limitName(measure)];
    const row: Guardrail = { measure, ...(limit === undefined ? {} : { limit }) };
    // A side that spent nothing in a unit is billed in another one, which this one can't be set against.
    if (isCost && !(spent.baseline && spent.candidate)) {
      const side = spent.baseline ? "baseline" : "candidate";
      return [{ ...row, [side]: clean(mean(spent.baseline ? baseline : candidate)) }];
    }
    const { difference, interval } = pairedOn(baseline, candidate);
    const means = { baseline: clean(mean(baseline)), candidate: clean(mean(candidate)) };
    return [
      {
        ...row,
        ...means,
        difference,
        ...(interval ? { interval } : {}),
        ...(limit === undefined ? {} : { broken: clean(means.candidate - means.baseline * (1 + limit)) > 0 }),
      },
    ];
  });
  return { guardrails, ...(costUnknown ? { costUnknown: true as const } : {}) };
}

export function compare(
  grades: CaseGrades[],
  { margin, k, guardrails = {} }: { margin: number; k: number; guardrails?: GuardrailLimits },
): Comparison {
  const graded = (side: (number | undefined)[]) => side.filter((g) => g !== undefined);
  const paired: GradedCase[] = grades
    .map((c) => ({ ...c, baseline: graded(c.baseline), candidate: graded(c.candidate) }))
    .filter((c) => c.baseline.length > 0 && c.candidate.length > 0);
  const pairs = grades.map(pairsOf).filter((c) => c.length > 0);
  const n = pairs.length;
  const wins = n > 0 ? winsOf(pairs) : undefined;
  const reliability = reliabilityOf(paired);
  const means = () => {
    const baseline = paired.map((c) => mean(c.baseline));
    const candidate = paired.map((c) => mean(c.candidate));
    const { difference, interval } = pairedOn(baseline, candidate);
    return {
      baseline: clean(mean(baseline)),
      candidate: clean(mean(candidate)),
      difference,
      ...(interval ? { interval } : {}),
    };
  };
  const summary = {
    cases: n,
    detectable: detectableEffect(grades.length, k),
    ...(wins ? { wins } : {}),
    ...(paired.length > 0 ? means() : {}),
    ...(reliability ? { reliability } : {}),
    ...guardrailsOf(paired, guardrails),
  };
  if (!wins?.interval) return { ...summary, verdict: "cant-tell" };

  const verdict = verdictOf(wins.score, wins.interval, margin);
  if (verdict !== "cant-tell") return { ...summary, verdict };

  // The widest interval half-width that would give another verdict, if the win score stayed what it is.
  const settling = Math.max(Math.abs(wins.score), margin - Math.abs(wins.score));
  const { sd } = pairedOn(
    pairs.map(() => 0),
    pairs.map((c) => mean(c)),
  );
  return {
    ...summary,
    verdict,
    ...(settling > 0 ? { casesNeeded: Math.max(n + 1, Math.ceil(((POWER * sd) / settling) ** 2)) } : {}),
  };
}
