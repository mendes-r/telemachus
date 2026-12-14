/**
 * The statistics of a Benchmark Run: what its grades say about the candidate against the baseline. Pure, so the UI uses
 * it too. The formulas are in docs/research/workflow-benchmarking.md §2.
 *
 * Grades, means, differences and the margin are all on the grades' own scale, from 0 to 1: 0.05 is 5 points.
 */

export type Verdict = "better" | "better-within-margin" | "worse" | "no-meaningful-difference" | "cant-tell";

/** The grades of one Benchmark Case's graded Trials, by side. */
export interface CaseGrades {
  case: string;
  baseline: number[];
  candidate: number[];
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

function verdictOf(difference: number, interval: [number, number], margin: number): Verdict {
  const [low, high] = interval;
  if (low > margin) return "better";
  if (low > 0) return "better-within-margin";
  if (high < 0) return "worse";
  if (low >= -margin && high <= margin) return "no-meaningful-difference";
  return "cant-tell";
}

export function compare(grades: CaseGrades[], { margin, k }: { margin: number; k: number }): Comparison {
  const paired = grades.filter((c) => c.baseline.length > 0 && c.candidate.length > 0);
  const n = paired.length;
  const detectable = detectableEffect(grades.length, k);
  if (n === 0) return { cases: 0, verdict: "cant-tell", detectable };

  const baseline = paired.map((c) => mean(c.baseline));
  const candidate = paired.map((c) => mean(c.candidate));
  const differences = paired.map((_, i) => candidate[i]! - baseline[i]!);
  const difference = clean(mean(differences));
  const summary = {
    cases: n,
    baseline: clean(mean(baseline)),
    candidate: clean(mean(candidate)),
    difference,
    detectable,
  };
  if (n < 2) return { ...summary, verdict: "cant-tell" };

  const sd = clean(Math.sqrt(differences.reduce((sum, d) => sum + (d - difference) ** 2, 0) / (n - 1)));
  const half = (studentT(n - 1) * sd) / Math.sqrt(n);
  const interval: [number, number] = [clean(difference - half), clean(difference + half)];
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
