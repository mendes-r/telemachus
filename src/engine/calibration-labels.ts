/**
 * Calibration Labels in the working copy: writing one for a Trial of a Benchmark Run, and how far they let the
 * Benchmark's judges be trusted. Nothing here commits; a Benchmark Run reads only what the Designer did.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import { header, readBenchmarkDraft } from "./benchmark-editing.js";
import type { BenchmarkRunRecord, Side } from "./benchmark-run-record.js";
import {
  BENCHMARKS_DIR,
  LABEL_FILE,
  LabelSchema,
  parseAs,
  thresholdsOf,
  type CalibrationLabelFile,
} from "./benchmarks.js";
import { calibrationOf, type Calibration, type LabelGrade } from "./calibration.js";
import { findModelProfile, samePair } from "./model-profile.js";
import { loadModelProfiles } from "./model-profiles-file.js";
import { EngineError } from "./runs.js";
import type { WorkspaceGit } from "./workspace-git.js";

/** One Trial of a Benchmark Run. */
export interface TrialKey {
  case: string;
  side: Side;
  number: number;
}

async function labelAt(path: string, file: string): Promise<CalibrationLabelFile | undefined> {
  const source = await readFile(path, "utf8").catch(() => undefined);
  return source === undefined ? undefined : parseAs(LabelSchema, source, file);
}

async function labelsIn(workspaceDir: string, id: string): Promise<CalibrationLabelFile[]> {
  const root = `${BENCHMARKS_DIR}/${id}`;
  const names = await readdir(join(workspaceDir, root, "labels")).catch(() => []);
  const paths = names.map((name) => `labels/${name}`).filter((path) => LABEL_FILE.test(path));
  const found = await Promise.all(
    paths.sort().map((path) => labelAt(join(workspaceDir, root, path), `${root}/${path}`)),
  );
  return found.flatMap((label) => (label ? [label] : []));
}

/**
 * The calibration of a Benchmark as the working copy has it, labels not yet committed included. It has no judges while
 * no Case has a Judge Grader.
 */
export async function workingCalibration(workspaceDir: string, git: WorkspaceGit, id: string): Promise<Calibration> {
  const { calibration } = await header(workspaceDir, id);
  const { judges: named, cases } = await readBenchmarkDraft(workspaceDir, git, id);
  const { profiles } = await loadModelProfiles(workspaceDir);
  const judges = cases.some((c) => c.grader?.type === "judge")
    ? named.flatMap((name) => {
        const found = findModelProfile(profiles, name);
        return found ? [{ profile: found.name, provider: found.provider, model: found.model }] : [];
      })
    : [];
  return calibrationOf(await labelsIn(workspaceDir, id), judges, thresholdsOf(calibration));
}

/**
 * Writes the Designer's grade of what a Trial's judges were shown into its Benchmark, with that copy and their grades of
 * it. The same result has the same file, so it counts once, however often it is labelled.
 */
export async function labelTrial(
  workspaceDir: string,
  git: WorkspaceGit,
  run: BenchmarkRunRecord | undefined,
  runId: string,
  at: TrialKey,
  label: LabelGrade,
): Promise<Calibration> {
  if (!run) throw new EngineError("unknown-benchmark-run", `No Benchmark Run "${runId}"`);
  const invalid = (why: string) => new EngineError("invalid-calibration-label", why);
  const trial = run.trials.find((t) => t.case === at.case && t.side === at.side && t.number === at.number);
  if (!trial?.judgements || trial.judgeShown === undefined)
    throw invalid("No judge was shown a result of this Trial, so there is nothing to label");
  const score = typeof label === "number" && label >= 0 && label <= 1;
  if (trial.judgeScale === "score" ? !score : label !== "pass" && label !== "fail")
    throw invalid(trial.judgeScale === "score" ? "The label must be a score from 0 to 1" : "The label: pass or fail");
  const { folder } = await header(workspaceDir, run.benchmark);
  const shown = trial.judgeShown;
  const hash = createHash("sha256").update(shown).digest("hex").slice(0, 16);
  const path = join(folder, "labels", `${trial.case}-${hash}.yaml`);
  const now = trial.judgements.flatMap(({ judge: { provider, model }, grade }) =>
    grade === undefined ? [] : [{ provider, model, grade }],
  );
  // Another judge's grade of the same result, from before, still measures that judge.
  const before = (await labelAt(path, path).catch(() => undefined))?.judged ?? [];
  const judged = [...before.filter((old) => !now.some((j) => samePair(j, old))), ...now];
  await mkdir(join(folder, "labels"), { recursive: true });
  // Unfolded, so that the copy reads and diffs as what it is.
  await writeFile(path, stringify({ case: trial.case, label, judged, shown }, { lineWidth: 0 }));
  return workingCalibration(workspaceDir, git, run.benchmark);
}
