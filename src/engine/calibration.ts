/**
 * Calibration: how far to trust a judge, by how well its grades agree with the Designer's Calibration Labels of the same
 * results. Agreement is Cohen's κ on pass or fail, a score being a pass from 0.5. Pure, so the UI uses it too.
 */
import { samePair, type InlineModel, type ResolvedModel } from "./model-profile.js";

/** The Designer's grade of a result: pass or fail, or a score from 0 to 1. */
export type LabelGrade = "pass" | "fail" | number;

/** What calibration reads of one Calibration Label. */
export interface CalibrationLabel {
  label: LabelGrade;
  /** What judges made of the same result, each by its Provider and model. */
  judged: (InlineModel & { grade: number })[];
}

export interface CalibrationThresholds {
  /** A Benchmark Run is refused below this many labels, or this κ. */
  minLabels: number;
  minKappa: number;
  /** The judge is fully trusted from this many labels with this κ. */
  trustedLabels: number;
  trustedKappa: number;
}

/** A Benchmark may raise these, never lower them. */
export const DEFAULT_THRESHOLDS: CalibrationThresholds = {
  minLabels: 30,
  minKappa: 0.4,
  trustedLabels: 100,
  trustedKappa: 0.6,
};

export interface JudgeCalibration {
  judge: ResolvedModel;
  /** The labels its κ rests on: those of results it has graded. */
  labels: number;
  /** Absent when chance alone would make the two agree on everything, or with no label. */
  kappa?: number;
  /** `refused`: no Benchmark Run is started on it. `partial`: its verdicts are read with caution. */
  trust: "refused" | "partial" | "full";
}

export interface Calibration {
  thresholds: CalibrationThresholds;
  /** How many Calibration Labels are passes, and how many fails. */
  passes: number;
  fails: number;
  judges: JudgeCalibration[];
}

export const isPass = (grade: LabelGrade) => grade === "pass" || (typeof grade === "number" && grade >= 0.5);

/** Cohen's κ of pairs of pass or fail; undefined when chance agreement is certain. */
function kappaOf(pairs: (readonly [boolean, boolean])[]): number | undefined {
  const n = pairs.length;
  const share = (of: (pair: readonly [boolean, boolean]) => boolean) => pairs.filter(of).length / n;
  const [first, second] = [share(([a]) => a), share(([, b]) => b)];
  const chance = first * second + (1 - first) * (1 - second);
  if (n === 0 || chance > 1 - 1e-12) return undefined;
  return (share(([a, b]) => a === b) - chance) / (1 - chance);
}

/** Whether a κ reaches a threshold, forgiving what floating point loses: 0.4 may come out as 0.39999999999999997. */
const reaches = (kappa: number | undefined, least: number) => kappa !== undefined && kappa >= least - 1e-9;

export function calibrationOf(
  labels: readonly CalibrationLabel[],
  judges: readonly ResolvedModel[],
  thresholds: CalibrationThresholds,
): Calibration {
  const passes = labels.filter((l) => isPass(l.label)).length;
  return {
    thresholds,
    passes,
    fails: labels.length - passes,
    judges: judges.map((judge) => {
      const pairs = labels.flatMap(({ label, judged }) => {
        const said = judged.find((j) => samePair(j, judge));
        return said ? [[isPass(label), isPass(said.grade)] as const] : [];
      });
      const kappa = kappaOf(pairs);
      const enough = (count: number, least: number) => pairs.length >= count && reaches(kappa, least);
      const trust = enough(Math.max(thresholds.trustedLabels, thresholds.minLabels), thresholds.trustedKappa)
        ? "full"
        : enough(thresholds.minLabels, thresholds.minKappa)
          ? "partial"
          : "refused";
      return { judge, labels: pairs.length, ...(kappa === undefined ? {} : { kappa }), trust };
    }),
  };
}

export const kappaText = (kappa: number | undefined) => (kappa === undefined ? "not measurable" : kappa.toFixed(2));

/** Why no Benchmark Run is started on these judges; empty when one is. */
export function calibrationProblems({ judges, thresholds }: Calibration): string[] {
  return judges.flatMap(({ judge, labels, kappa, trust }) => {
    if (trust !== "refused") return [];
    const name = `judge "${judge.profile}"`;
    if (labels < thresholds.minLabels)
      return [`${name} rests on ${labels} Calibration Labels, and needs at least ${thresholds.minLabels}`];
    if (kappa === undefined)
      return [`κ of ${name} can't be measured while every label and grade is a pass: label some fails`];
    return [`${name} agrees with your labels at κ = ${kappa.toFixed(2)}, below ${thresholds.minKappa}`];
  });
}

/** What a report says of the judges that are not yet fully trusted. */
export function calibrationNotes({ judges }: Calibration): string[] {
  return judges.flatMap(({ judge, labels, kappa, trust }) => {
    if (trust === "full") return [];
    const who = judges.length === 1 ? "Judge" : `Judge "${judge.profile}"`;
    const count = `${labels} ${labels === 1 ? "label" : "labels"}`;
    return [`${who} not yet fully calibrated (${count}, κ = ${kappaText(kappa)}).`];
  });
}
