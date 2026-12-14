/**
 * The statistics of a Benchmark Run: what its grades say about the candidate against the baseline. Pure, so the UI uses
 * it too. The formulas are in docs/research/workflow-benchmarking.md §2.
 *
 * Grades, means, differences and the margin are all on the grades' own scale, from 0 to 1: 0.05 is 5 points.
 */

import type { Measure, Measurements } from "./measurements.js";

export type Verdict = "better" | "better-within-margin" | "worse" | "no-meaningful-difference" | "cant-tell";

/** The grades of one Benchmark Case's graded Trials, by side. */
export interface CaseGrades {
  case: string;
  baseline: number[];
  candidate: number[];
  /** What each graded Trial's Run measured, for the guardrails. */
  measured?: { baseline: Measurements[]; candidate: Measurements[] };
}

/** What the Designer may put a limit on. Cost is one limit, held against each unit of cost by itself. */
export type GuardrailName = "cost" | "turns" | "duration" | "visits";
/** The most the candidate may be above the baseline, as a share of the baseline: 0.2 is 20% more. */
export type GuardrailLimits = Partial<Record<GuardrailName, number>>;

const COST_UNITS = ["costUsd", "estimatedCostUsd", "credits"] as const;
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

export interface Comparison {
  /** The Cases with a grade on both sides: only they are compared. */
  cases: number;
  /** The mean grade of each side over those Cases. Absent, with the difference, when there are none. */
  baseline?: number;
  candidate?: number;
  /** The paired mean difference, candidate less baseline. */
  difference?: number;
  /** The difference's 95% interval. Absent for fewer than 2 Cases, which have no spread. */
  interval?: [number, number];
  verdict: Verdict;
  /** The smallest effect this many Cases and K could be expected to detect, as assumed before any was run. */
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
 * What is assumed before anything is measured: the variance across Cases of the true difference (ω²), and the variance
 * of one Case's Trials (σ²). Those of the research note's power table.
 */
const BETWEEN_CASES = 0.02;
const WITHIN_CASE = 0.15;

export const detectableEffect = (cases: number, k: number): number =>
  POWER * Math.sqrt((BETWEEN_CASES + (2 * WITHIN_CASE) / k) / cases);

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

function reliabilityOf(paired: CaseGrades[]): Reliability | undefined {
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
const unpriced = ({ steps }: Measurements) =>
  Object.values(steps).some((m) => m.inputTokens + m.outputTokens > 0 && COST_UNITS.every((unit) => !(m[unit] > 0)));

function guardrailsOf(paired: CaseGrades[], limits: GuardrailLimits) {
  const cases = paired.flatMap(({ measured }) =>
    measured && measured.baseline.length > 0 && measured.candidate.length > 0 ? [measured] : [],
  );
  if (cases.length === 0) return {};
  const costUnknown = cases.some((c) => [...c.baseline, ...c.candidate].some(unpriced));
  const measures: GuardrailMeasure[] = [...(costUnknown ? [] : COST_UNITS), "turns", "latencyMs", "visits"];
  const guardrails = measures.flatMap((measure): Guardrail[] => {
    // A Run recorded before a measurement existed doesn't have it.
    const perCase = (runs: Measurements[]) => mean(runs.map((r) => (r.total as Partial<Measure>)[measure] ?? 0));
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
  const paired = grades.filter((c) => c.baseline.length > 0 && c.candidate.length > 0);
  const n = paired.length;
  const detectable = detectableEffect(grades.length, k);
  if (n === 0) return { cases: 0, verdict: "cant-tell", detectable };

  const baseline = paired.map((c) => mean(c.baseline));
  const candidate = paired.map((c) => mean(c.candidate));
  const { difference, sd, interval } = pairedOn(baseline, candidate);
  const reliability = reliabilityOf(paired);
  const summary = {
    cases: n,
    baseline: clean(mean(baseline)),
    candidate: clean(mean(candidate)),
    difference,
    detectable,
    ...(reliability ? { reliability } : {}),
    ...guardrailsOf(paired, guardrails),
  };
  if (!interval) return { ...summary, verdict: "cant-tell" };

  const verdict = verdictOf(difference, interval, margin);
  if (verdict !== "cant-tell") return { ...summary, interval, verdict };

  // The widest interval half-width that would give another verdict, if the difference stayed what it is.
  const settling = Math.max(Math.abs(difference), margin - Math.abs(difference));
  return {
    ...summary,
    interval,
    verdict,
    ...(settling > 0 ? { casesNeeded: Math.max(n + 1, Math.ceil(((POWER * sd) / settling) ** 2)) } : {}),
  };
}
