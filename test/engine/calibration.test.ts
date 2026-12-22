import { expect, it } from "vitest";
import {
  calibrationNotes,
  calibrationOf,
  calibrationProblems,
  DEFAULT_THRESHOLDS,
  type CalibrationLabel,
} from "../../src/engine/calibration.js";

const judge = { profile: "Grading", provider: "anthropic" as const, model: "m-judge" };

/** `count` labels of one kind, each with the grade the judge gave the same result. */
const some = (count: number, label: CalibrationLabel["label"], grade: number): CalibrationLabel[] =>
  Array.from({ length: count }, () => ({ label, judged: [{ provider: "anthropic", model: "m-judge", grade }] }));

/** The counts of a 2x2 table: you pass it and so does the judge, and so on. */
const table = (both: number, onlyYou: number, onlyJudge: number, neither: number) => [
  ...some(both, "pass", 1),
  ...some(onlyYou, "pass", 0),
  ...some(onlyJudge, "fail", 1),
  ...some(neither, "fail", 0),
];

const of = (labels: CalibrationLabel[], thresholds = DEFAULT_THRESHOLDS) => calibrationOf(labels, [judge], thresholds);

it("measures a judge's agreement with the labels as Cohen's κ", () => {
  // Agreement 35/50 = 0.7, by chance 0.5 x 0.6 + 0.5 x 0.4 = 0.5: κ = 0.2 / 0.5.
  const [measured] = of(table(20, 5, 10, 15)).judges;

  expect(measured).toMatchObject({ judge, labels: 50 });
  expect(measured!.kappa).toBeCloseTo(0.4, 10);
  // All agreed, and no better than chance.
  expect(of(table(10, 0, 0, 10)).judges[0]!.kappa).toBeCloseTo(1, 10);
  expect(of(table(25, 25, 25, 25)).judges[0]!.kappa).toBeCloseTo(0, 10);
});

it("rounds scores to pass or fail at 0.5", () => {
  const labels = [...some(5, 0.5, 0.9), ...some(5, 0.49, 0.2)];

  const calibration = of(labels);

  expect(calibration).toMatchObject({ passes: 5, fails: 5 });
  expect(calibration.judges[0]!.kappa).toBeCloseTo(1, 10);
});

it("rests each judge's κ on the labels that carry its grade, told apart by model", () => {
  const other = some(7, "fail", 0).map((l) => ({ ...l, judged: [{ ...l.judged[0]!, model: "m-other" }] }));

  const calibration = of([...table(3, 0, 0, 3), ...other]);

  expect(calibration).toMatchObject({ passes: 3, fails: 10 });
  expect(calibration.judges[0]!.labels).toBe(6);
});

it("has no κ while every label and grade is a pass, since chance alone would agree", () => {
  const calibration = of(some(40, "pass", 1));

  expect(calibration.judges[0]).toMatchObject({ labels: 40, trust: "refused" });
  expect(calibration.judges[0]!.kappa).toBeUndefined();
  expect(calibrationProblems(calibration)).toEqual([
    'κ of judge "Grading" can\'t be measured while every label and grade is a pass: label some fails',
  ]);
});

it("refuses below 30 labels or κ 0.4, and trusts fully from 100 labels and κ 0.6", () => {
  const trust = (labels: CalibrationLabel[]) => of(labels).judges[0]!.trust;

  expect(trust(table(15, 0, 0, 14))).toBe("refused");
  expect(trust(table(15, 0, 0, 15))).toBe("partial");
  // κ exactly 0.4 is not clearly bad.
  expect(trust(table(20, 5, 10, 15))).toBe("partial");
  expect(trust(table(20, 6, 10, 14))).toBe("refused");
  expect(trust(table(50, 0, 0, 49))).toBe("partial");
  expect(trust(table(50, 0, 0, 50))).toBe("full");
  // 100 labels and κ = 0.6 are enough; just under is not.
  expect(trust(table(40, 10, 10, 40))).toBe("full");
  expect(trust(table(39, 11, 10, 40))).toBe("partial");
});

it("goes by a Benchmark's raised thresholds", () => {
  const raised = { minLabels: 40, minKappa: 0.7, trustedLabels: 200, trustedKappa: 0.8 };
  const trust = (labels: CalibrationLabel[]) => of(labels, raised).judges[0]!.trust;

  expect(trust(table(15, 0, 0, 15))).toBe("refused");
  expect(trust(table(40, 10, 10, 40))).toBe("refused");
  expect(trust(table(50, 0, 0, 50))).toBe("partial");
});

it("holds full trust to a raised threshold that is above the one for it", () => {
  // κ = 0.6, which the default full trust takes, on 100 labels.
  const labels = table(40, 10, 10, 40);

  const stricter = of(labels, { ...DEFAULT_THRESHOLDS, minKappa: 0.8 });
  const larger = of(labels, { ...DEFAULT_THRESHOLDS, minLabels: 120 });

  expect(stricter.judges[0]!.trust).toBe("refused");
  expect(larger.judges[0]!.trust).toBe("refused");
  expect(calibrationProblems(stricter)).toEqual(['judge "Grading" agrees with your labels at κ = 0.60, below 0.8']);
});

it("says why a judge is refused, and that it is not yet fully calibrated", () => {
  expect(calibrationProblems(of(table(6, 0, 0, 6)))).toEqual([
    'judge "Grading" rests on 12 Calibration Labels, and needs at least 30',
  ]);
  expect(calibrationProblems(of(table(10, 10, 10, 10)))).toEqual([
    'judge "Grading" agrees with your labels at κ = 0.00, below 0.4',
  ]);
  expect(calibrationNotes(of(table(20, 5, 10, 15)))).toEqual(["Judge not yet fully calibrated (50 labels, κ = 0.40)."]);
  expect(calibrationNotes(of([]))).toEqual(["Judge not yet fully calibrated (0 labels, κ not measurable yet)."]);
  expect(calibrationNotes(of(table(50, 0, 0, 50)))).toEqual([]);
});
