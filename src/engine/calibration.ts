/**
 * Calibration: how far to trust a judge or a Judge Panel, by how well its grades agree with the Designer's Calibration
 * Labels of the same results. Agreement is Cohen's κ on pass or fail, a score being a pass from 0.5. Pure, so the UI
 * uses it too.
 */
import { isPassingGrade, panelGrade } from "./judge-panel.js";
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
  /** Below this many labels, or this κ, a Measurement is marked unverified, or refused if labels are required. */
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

/** How well grades agree with the Designer's, and how far that lets them be trusted. */
export interface Agreement {
  /** The labels its κ rests on: those of results it has graded. */
  labels: number;
  /** Absent when chance alone would make the two agree on everything, or with no label. */
  kappa?: number;
  /** `refused`: a Measurement on it is marked unverified, or not started if labels are required. `partial`: its verdicts are read with caution. */
  trust: "refused" | "partial" | "full";
}

export interface JudgeCalibration extends Agreement {
  judge: ResolvedModel;
}

export interface Calibration {
  thresholds: CalibrationThresholds;
  /** How many Calibration Labels are passes, and how many fails. */
  passes: number;
  fails: number;
  /** One judge, or each member of a Judge Panel. The thresholds apply to a member only as the one judge. */
  judges: JudgeCalibration[];
  /** Of the grade a Judge Panel's current members come to, over the labels that every one of them has graded. */
  panel?: Agreement;
}

export const isPass = (grade: LabelGrade) => grade === "pass" || (typeof grade === "number" && isPassingGrade(grade));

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

/** The agreement of one grade per label with the Designer's, over the labels that have it. */
function agreement(
  labels: readonly CalibrationLabel[],
  gradeOf: (label: CalibrationLabel) => number | undefined,
  thresholds: CalibrationThresholds,
): Agreement {
  const pairs = labels.flatMap((label) => {
    const grade = gradeOf(label);
    return grade === undefined ? [] : [[isPass(label.label), isPassingGrade(grade)] as const];
  });
  const kappa = kappaOf(pairs);
  const enough = (count: number, least: number) => pairs.length >= count && reaches(kappa, least);
  // Full trust asks for no less than a Measurement does, whichever of the two a Benchmark raised.
  const trust = enough(
    Math.max(thresholds.trustedLabels, thresholds.minLabels),
    Math.max(thresholds.trustedKappa, thresholds.minKappa),
  )
    ? "full"
    : enough(thresholds.minLabels, thresholds.minKappa)
      ? "partial"
      : "refused";
  return { labels: pairs.length, ...(kappa === undefined ? {} : { kappa }), trust };
}

const gradeFrom = (judge: ResolvedModel, { judged }: CalibrationLabel) => judged.find((j) => samePair(j, judge))?.grade;

/** What the panel's members come to on a label's result: a label that is a score was given to a judge that scores. */
function panelGradeFrom(judges: readonly ResolvedModel[], label: CalibrationLabel): number | undefined {
  const grades = judges.flatMap((judge) => gradeFrom(judge, label) ?? []);
  if (grades.length < judges.length) return undefined;
  return panelGrade(typeof label.label === "number" ? "score" : "pass-fail", grades);
}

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
    judges: judges.map((judge) => ({ judge, ...agreement(labels, (l) => gradeFrom(judge, l), thresholds) })),
    ...(judges.length > 1 ? { panel: agreement(labels, (l) => panelGradeFrom(judges, l), thresholds) } : {}),
  };
}

export const kappaText = (kappa: number | undefined) =>
  kappa === undefined ? "κ not measurable yet" : `κ = ${kappa.toFixed(2)}`;

/** What the thresholds apply to, and what to call it: the Judge Panel, or else the one judge. */
function gated({ judges, panel }: Calibration): (Agreement & { name: string })[] {
  if (panel) return [{ name: "the Judge Panel", ...panel }];
  return judges.map((j) => ({ name: `judge "${j.judge.profile}"`, ...j }));
}

/** Why no Measurement is started on these judges; empty when one is. */
export function calibrationProblems(calibration: Calibration): string[] {
  const { minLabels, minKappa } = calibration.thresholds;
  return gated(calibration).flatMap(({ name, labels, kappa, trust }) => {
    if (trust !== "refused") return [];
    if (labels < minLabels) return [`${name} rests on ${labels} Calibration Labels, and needs at least ${minLabels}`];
    if (kappa === undefined)
      return [`κ of ${name} can't be measured while every label and grade is a pass: label some fails`];
    return [`${name} agrees with your labels at κ = ${kappa.toFixed(2)}, below ${minKappa}`];
  });
}

/** What a report says of a judge or Judge Panel that is not yet fully trusted. */
export function calibrationNotes(calibration: Calibration): string[] {
  const who = calibration.panel ? "Judge Panel" : "Judge";
  return gated(calibration).flatMap(({ labels, kappa, trust }) => {
    if (trust === "full") return [];
    const count = `${labels} ${labels === 1 ? "label" : "labels"}`;
    return [`${who} not yet fully calibrated (${count}, ${kappaText(kappa)}).`];
  });
}

/** What a report says of the judge or Judge Panel of a Measurement made although it was not calibrated well enough. */
export const unverifiedNote = (calibration: Calibration) =>
  `Unverified judge: ${calibrationProblems(calibration).join("; ")}. Nothing shows that its grades agree well enough with yours.`;
