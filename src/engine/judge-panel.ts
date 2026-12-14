/**
 * A Judge Panel: how many judges one has, what their grades of one result come to, and whether they split on it. Pure,
 * so the UI uses it too.
 */
import type { TrialRecord } from "./benchmark-run-record.js";
import type { JudgeGrader } from "./benchmarks.js";

export type JudgeScale = JudgeGrader["scale"];

/** How many judges a Judge Panel has, and from how many different Providers at least. */
export const PANEL = { smallest: 3, largest: 5, providers: 3 };

/** A grade read as pass or fail: a score is a pass from 0.5. */
export const isPassingGrade = (grade: number) => grade >= 0.5;

/**
 * The majority for pass or fail, a tie being a fail, and the mean for scores. One judge's grade is its own. The mean is
 * rounded, so that the same scores in another order are the same grade and don't win a pair.
 */
export function panelGrade(scale: JudgeScale, grades: readonly number[]): number {
  if (scale === "pass-fail") return grades.filter(isPassingGrade).length * 2 > grades.length ? 1 : 0;
  const mean = grades.reduce((sum, grade) => sum + grade, 0) / grades.length;
  return Math.round(mean * 1e12) / 1e12;
}

/** Whether some members passed a result that others failed. A member that gave no grade is neither. */
export const isSplit = (grades: readonly number[]) => new Set(grades.map(isPassingGrade)).size > 1;

/** The Trials whose Judge Panel split, which are the ones most worth a Calibration Label. */
export const splitTrials = (trials: readonly TrialRecord[]) =>
  trials.filter((t) => isSplit((t.judgements ?? []).flatMap((j) => (j.grade === undefined ? [] : [j.grade]))));
