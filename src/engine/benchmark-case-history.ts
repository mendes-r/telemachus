/**
 * One Benchmark Case followed across versions of its Workflow: what its Reference Run did, beside what every Benchmark
 * Run's Trials did on it. The Reference Run's numbers are shown as a reference and are no part of any Comparison.
 */
import { caseHashes } from "./benchmark-hashes.js";
import { draftOf, type BenchmarkCaseDraft } from "./benchmark-editing.js";
import type { MeasurementRecord, MeasuredSetup, TrialRecord } from "./measurement-record.js";
import { readBenchmark, type BenchmarkSource } from "./benchmarks.js";
import type { Measurements } from "./measurements.js";
import { EngineError } from "./runs.js";

/** What one Trial of a Measurement did on the Case. */
export interface CaseTrial {
  number: number;
  status: TrialRecord["status"];
  grade?: number;
  errorKind?: TrialRecord["errorKind"];
  measurements?: Measurements;
}

/** One Measurement's part in a Case's history. */
export interface CaseRun {
  /** The Measurement's id. */
  id: string;
  startedAt: string;
  status: MeasurementRecord["status"];
  /** The Setup it measured: its Workflow Version, when it matches one, and its commit, when it was read from one. */
  measured: Pick<MeasuredSetup, "setup" | "version" | "commit">;
  trials: CaseTrial[];
  /** Its judge had not met the calibration thresholds when it was measured. */
  unverifiedJudge?: true;
  /** Why the Case was left out of this Measurement: its Run Inputs did not fit the Setup. */
  excluded?: string[];
  /**
   * The Case has changed since this Measurement measured it, so a Comparison leaves it out of this Case:
   * `case` (its start or Run Inputs) or `grader` (its criteria).
   */
  changed?: "case" | "grader";
}

export interface BenchmarkCaseView {
  case: BenchmarkCaseDraft;
  /** Newest first: the Measurements that measured the Case or left it out. */
  runs: CaseRun[];
}

/** A Case with every Measurement's Trials on it, by the Measurements given, which are all of this Workspace's. */
export async function readCaseView(
  source: BenchmarkSource,
  workflowId: string,
  caseId: string,
  records: MeasurementRecord[],
): Promise<BenchmarkCaseView> {
  const draft = await readCase(source, workflowId, caseId);
  // What the Case is now; when the Benchmark can't be read whole, nothing is said to have changed.
  const now = await readBenchmark(source, workflowId)
    .then((b) => caseHashes(b)[caseId])
    .catch((e: unknown) => {
      if (e instanceof EngineError) return undefined;
      throw e;
    });
  const runs: CaseRun[] = [];
  for (const record of records) {
    if (record.benchmark !== workflowId) continue;
    const trials = record.trials
      .filter((t) => t.case === caseId)
      .sort((a, b) => a.number - b.number)
      .map(({ number, status, grade, errorKind, measurements }) => ({
        number,
        status,
        ...(grade === undefined ? {} : { grade }),
        ...(errorKind === undefined ? {} : { errorKind }),
        ...(measurements ? { measurements } : {}),
      }));
    const excluded = record.excluded?.find((e) => e.case === caseId)?.problems;
    if (trials.length === 0 && !excluded) continue;
    const then = record.caseHashes?.[caseId];
    const changed =
      !now || !then ? undefined : then.case !== now.case ? "case" : then.grader !== now.grader ? "grader" : undefined;
    const { setup, version, commit } = record.measured;
    runs.push({
      id: record.id,
      startedAt: record.startedAt,
      status: record.status,
      measured: { ...(setup ? { setup } : {}), ...(version ? { version } : {}), ...(commit ? { commit } : {}) },
      trials,
      ...(record.unverifiedJudge ? { unverifiedJudge: record.unverifiedJudge } : {}),
      ...(excluded ? { excluded } : {}),
      ...(changed ? { changed } : {}),
    });
  }
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { case: draft, runs };
}

async function readCase(source: BenchmarkSource, workflowId: string, caseId: string): Promise<BenchmarkCaseDraft> {
  const found = (await source.branch.files(`${workflowId}/cases/`)).some(
    (f) => f.path === `${workflowId}/cases/${caseId}.yaml`,
  );
  if (!found)
    throw new EngineError(
      "unknown-benchmark-case",
      `The Benchmark of "${workflowId}" has no Benchmark Case "${caseId}"`,
    );
  return draftOf(source, workflowId, caseId);
}
