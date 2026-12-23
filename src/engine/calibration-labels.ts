/**
 * Calibration Labels on the Benchmark's branch: writing one for a Trial of a Measurement, and how far they let the
 * Benchmark's judges be trusted.
 */
import { createHash } from "node:crypto";
import { stringify } from "yaml";
import { benchmarkFolder } from "./benchmark-branch.js";
import { readBenchmarkDraft } from "./benchmark-editing.js";
import { findTrial, type MeasurementRecord, type TrialKey } from "./measurement-record.js";
import {
  LABEL_FILE,
  LabelSchema,
  parseAs,
  readSettings,
  thresholdsOf,
  type BenchmarkSource,
  type CalibrationLabelFile,
} from "./benchmarks.js";
import { calibrationOf, type Calibration, type LabelGrade } from "./calibration.js";
import { findModelProfile, resolvedProfile, samePair } from "./model-profile.js";
import { loadModelProfiles } from "./model-profiles-file.js";
import { EngineError } from "./runs.js";

async function labelsIn({ branch }: BenchmarkSource, id: string): Promise<CalibrationLabelFile[]> {
  const root = benchmarkFolder(id);
  const files = (await branch.files(`${root}/labels/`)).filter((f) => LABEL_FILE.test(f.path.slice(root.length + 1)));
  files.sort((a, b) => a.path.localeCompare(b.path));
  const texts = await branch.texts(files.map((f) => f.id));
  return files.map((f, i) => parseAs(LabelSchema, texts[i]!, f.path));
}

/** How far a Benchmark's judges can be trusted. It has no judges while no Case has a Judge Grader. */
export async function workingCalibration(source: BenchmarkSource, id: string): Promise<Calibration> {
  const { calibration } = await readSettings(source.branch, id);
  const { judges: named, cases } = await readBenchmarkDraft(source, id);
  const { profiles } = await loadModelProfiles(source.workspaceDir);
  const judges = cases.some((c) => c.grader?.type === "judge")
    ? named.flatMap((name) => {
        const found = findModelProfile(profiles, name);
        return found ? [resolvedProfile(found)] : [];
      })
    : [];
  return calibrationOf(await labelsIn(source, id), judges, thresholdsOf(calibration));
}

/** The file of a Calibration Label: the same result has the same one, so it counts once, however often it is labelled. */
export function labelFile(
  workflowId: string,
  caseId: string,
  shown: string,
  label: LabelGrade,
  judged: CalibrationLabelFile["judged"],
) {
  const hash = createHash("sha256").update(shown).digest("hex").slice(0, 16);
  // Unfolded, so that the copy reads and diffs as what it is.
  return {
    path: `${benchmarkFolder(workflowId)}/labels/${caseId}-${hash}.yaml`,
    content: stringify({ case: caseId, label, judged, shown }, { lineWidth: 0 }),
  };
}

/**
 * Writes the Designer's grade of what a Trial's judges were shown into its Benchmark, with that copy and their grades of
 * it. The same result has the same file, so it counts once, however often it is labelled.
 */
export async function labelTrial(
  source: BenchmarkSource,
  run: MeasurementRecord | undefined,
  runId: string,
  at: TrialKey,
  label: LabelGrade,
): Promise<Calibration> {
  if (!run) throw new EngineError("unknown-measurement", `No Measurement "${runId}"`);
  const invalid = (why: string) => new EngineError("invalid-calibration-label", why);
  const trial = findTrial(run, at);
  if (!trial?.judgements || trial.judgeShown === undefined)
    throw invalid("No judge was shown a result of this Trial, so there is nothing to label");
  const score = typeof label === "number" && label >= 0 && label <= 1;
  if (trial.judgeScale === "score" ? !score : label !== "pass" && label !== "fail")
    throw invalid(
      trial.judgeScale === "score" ? "The label must be a score from 0 to 1" : "The label must be pass or fail",
    );
  const shown = trial.judgeShown;
  const { path } = labelFile(run.benchmark, trial.case, shown, label, []);
  const now = trial.judgements.flatMap(({ judge: { provider, model }, grade }) =>
    grade === undefined ? [] : [{ provider, model, grade }],
  );
  // Another judge's grade of the same result, from before, still measures that judge.
  const kept = await source.branch.read(path);
  const before = (kept === undefined ? undefined : parseAs(LabelSchema, kept, path))?.judged ?? [];
  const judged = [...before.filter((old) => !now.some((j) => samePair(j, old))), ...now];
  await source.branch.write(
    { put: { [path]: labelFile(run.benchmark, trial.case, shown, label, judged).content } },
    `Label a result of ${trial.case}`,
  );
  return workingCalibration(source, run.benchmark);
}
