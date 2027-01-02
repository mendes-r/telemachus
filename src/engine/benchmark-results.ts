/**
 * What a Measurement keeps beyond its local record (ADR 0018), and what a Comparison of two of them keeps: small
 * files in the Workflow's folder on the Benchmarks branch (ADR 0019). The Trials stay in the Measurement's own
 * record, and nothing here is ever laid into a Trial repository.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { benchmarkFolder, FOLDER_NAME, type BenchmarkBranch } from "./benchmark-branch.js";
import type { CaseHashes } from "./benchmark-hashes.js";
import type { MeasurementRecord, Judgement, TrialErrorKind, TrialRecord } from "./measurement-record.js";
import type { Measure, Measurements } from "./measurements.js";
import { EngineError } from "./runs.js";
import { compare, type Comparison, type GuardrailLimits, type GuardrailName } from "./verdict.js";

/**
 * What a graded Trial keeps once its Run record and Trial repository are deleted: its grade, what graded it, its
 * measurements and what it changed. Not what the judges were shown, which stays in the local record to be labelled.
 */
export interface ResultTrial {
  number: number;
  /** `null` for a Trial with no grade. */
  grade: number | null;
  errorKind?: TrialErrorKind;
  error?: string;
  measurements?: Measurements;
  /** What a command or output Grader printed. */
  graderOutput?: string;
  /** What each judge of a Judge Grader said, with its reasoning. */
  judgements?: Judgement[];
  /** What it changed against its Case's start, gzipped and base64 encoded. */
  diff?: string;
  diffError?: string;
}

const resultTrial = (t: TrialRecord): ResultTrial => ({
  number: t.number,
  grade: t.grade ?? null,
  ...(t.errorKind ? { errorKind: t.errorKind } : {}),
  ...(t.error ? { error: t.error } : {}),
  ...(t.measurements ? { measurements: t.measurements } : {}),
  ...(t.graderOutput !== undefined ? { graderOutput: t.graderOutput } : {}),
  ...(t.judgements ? { judgements: t.judgements } : {}),
  ...(t.diff !== undefined ? { diff: gzipSync(t.diff).toString("base64") } : {}),
  ...(t.diffError ? { diffError: t.diffError } : {}),
});

/** What one Benchmark Case came to in a Measurement. */
export interface ResultCase {
  case: string;
  /** The mean grade of the Trials that have one, from 0 to 1: the share of passes for a Grader that passes or fails. */
  passRate?: number;
  /** By Trial number, `null` for a Trial with no grade. */
  grades: (number | null)[];
  /** What each graded Trial's Run measured, for the Guardrails of a Comparison. */
  measures: Measurements[];
  /** Each Trial, by number: what is left of it once its Run record and Trial repository are deleted. */
  trials: ResultTrial[];
}

/** A Measurement of one Setup, as it is kept to be compared later. */
export interface BenchmarkResult {
  /** The id of the Measurement it summarizes, whose record holds the Trials. */
  id: string;
  benchmark: string;
  benchmarkCommit: string;
  workflowId: string;
  workflowFile?: string;
  /** The hash of the Setup measured. */
  setup: string;
  /** The Workflow Version the Setup matches; absent for a draft Setup. */
  version?: string;
  k: number;
  startedAt: string;
  finishedAt: string;
  /** What each Benchmark Case and its Grader hashed to. */
  caseHashes: Record<string, CaseHashes>;
  cases: ResultCase[];
  /** What the Trials spent, in each unit: never added to each other. Absent when nothing was counted. */
  cost?: Pick<Measure, "costUsd" | "estimatedCostUsd" | "credits">;
  stopped?: "budget" | "operator";
  unconfined?: true;
  /** Its judge or Judge Panel had not met the calibration thresholds when it was measured. */
  unverifiedJudge?: true;
  validityNotes: string[];
}

/** Which Measurement a Comparison set side by side, as it was when they were compared. */
export interface ResultRef {
  id: string;
  workflowId: string;
  setup: string;
  version?: string;
  startedAt: string;
  unverifiedJudge?: true;
}

export type ExclusionReason = "case-changed" | "grader-changed" | "only-baseline" | "only-candidate";

/** A Comparison of two Measurements, kept with the Margin and Guardrails it used. */
export interface StoredComparison {
  id: string;
  benchmark: string;
  baseline: ResultRef;
  candidate: ResultRef;
  margin: number;
  guardrails?: GuardrailLimits;
  createdAt: string;
  /** The Benchmark Cases left out, and why: only those unchanged since both were measured are paired. */
  excluded: { case: string; reason: ExclusionReason }[];
  /** Too few Benchmark Cases were paired for any verdict: the Verdict is can't tell. */
  tooFewPairs?: true;
  comparison: Comparison;
}

const GUARDRAIL_NAMES: readonly GuardrailName[] = ["cost", "turns", "duration", "visits"];

/** The summary of a finished Measurement of one Setup. */
export function summarize(run: MeasurementRecord): BenchmarkResult {
  const { measured } = run;
  if (!measured?.setup || !measured.workflowFile) throw new Error(`Measurement ${run.id} measured no Setup`);
  const cases = [...new Set(run.trials.map((t) => t.case))].map((id): ResultCase => {
    const trials = run.trials.filter((t) => t.case === id).sort((a, b) => a.number - b.number);
    const graded = trials.flatMap((t) => (t.grade === undefined ? [] : [t.grade]));
    return {
      case: id,
      ...(graded.length ? { passRate: graded.reduce((a, b) => a + b, 0) / graded.length } : {}),
      grades: trials.map((t) => t.grade ?? null),
      measures: trials.flatMap((t) => (t.grade !== undefined && t.measurements ? [t.measurements] : [])),
      trials: trials.map(resultTrial),
    };
  });
  const total = (unit: keyof NonNullable<BenchmarkResult["cost"]>) =>
    cases.reduce((sum, c) => sum + c.measures.reduce((s, m) => s + m.total[unit], 0), 0);
  const cost = { costUsd: total("costUsd"), estimatedCostUsd: total("estimatedCostUsd"), credits: total("credits") };
  return {
    id: run.id,
    benchmark: run.benchmark,
    benchmarkCommit: run.benchmarkCommit,
    workflowId: measured.workflowId,
    workflowFile: measured.workflowFile,
    setup: measured.setup,
    ...(measured.version ? { version: measured.version } : {}),
    k: run.k,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? new Date().toISOString(),
    caseHashes: run.caseHashes ?? {},
    cases,
    ...(Object.values(cost).some((v) => v > 0) ? { cost } : {}),
    ...(run.stopped ? { stopped: run.stopped } : {}),
    ...(run.unconfined ? { unconfined: run.unconfined } : {}),
    ...(run.unverifiedJudge ? { unverifiedJudge: run.unverifiedJudge } : {}),
    validityNotes: run.validityNotes ?? [],
  };
}

const refOf = ({ id, workflowId, setup, version, startedAt, unverifiedJudge }: BenchmarkResult): ResultRef => ({
  id,
  workflowId,
  setup,
  ...(version ? { version } : {}),
  startedAt,
  ...(unverifiedJudge ? { unverifiedJudge } : {}),
});

/** Sets two results side by side: pairs the Cases and Graders unchanged since both were measured, and judges them. */
export function compareResults(
  baseline: BenchmarkResult,
  candidate: BenchmarkResult,
  { margin, guardrails }: { margin: number; guardrails: GuardrailLimits },
): StoredComparison {
  const excluded: StoredComparison["excluded"] = [];
  const paired: [ResultCase, ResultCase][] = [];
  for (const b of baseline.cases) {
    const c = candidate.cases.find((x) => x.case === b.case);
    const [hb, hc] = [baseline.caseHashes[b.case], candidate.caseHashes[b.case]];
    if (!c) excluded.push({ case: b.case, reason: "only-baseline" });
    else if (hb?.case !== hc?.case) excluded.push({ case: b.case, reason: "case-changed" });
    else if (hb?.grader !== hc?.grader) excluded.push({ case: b.case, reason: "grader-changed" });
    else paired.push([b, c]);
  }
  for (const c of candidate.cases)
    if (!baseline.cases.some((b) => b.case === c.case)) excluded.push({ case: c.case, reason: "only-candidate" });
  const asGrades = (cases: ResultCase["grades"]) => cases.map((g) => g ?? undefined);
  const comparison = compare(
    paired.map(([b, c]) => ({
      case: b.case,
      baseline: asGrades(b.grades),
      candidate: asGrades(c.grades),
      measured: {
        baseline: b.measures,
        candidate: c.measures,
      },
    })),
    { margin, k: Math.min(baseline.k, candidate.k), guardrails },
  );
  return {
    id: randomUUID(),
    benchmark: baseline.benchmark,
    baseline: refOf(baseline),
    candidate: refOf(candidate),
    margin,
    ...(Object.keys(guardrails).length > 0 ? { guardrails } : {}),
    createdAt: new Date().toISOString(),
    excluded: excluded.sort((a, b) => a.case.localeCompare(b.case)),
    ...(comparison.wins?.interval ? {} : { tooFewPairs: true as const }),
    comparison,
  };
}

/** The margin and Guardrails of a Comparison, with the default Margin; refuses any out of range. */
export function comparisonSettings(request: { margin?: number; guardrails?: GuardrailLimits }) {
  const { margin = 0.1, guardrails = {} } = request;
  const problems = [
    ...(Number.isFinite(margin) && margin >= 0 && margin <= 1 ? [] : ["The margin must be from 0 to 1"]),
    ...Object.entries(guardrails).flatMap(([name, limit]) =>
      GUARDRAIL_NAMES.includes(name as GuardrailName) && Number.isFinite(limit) && limit >= 0
        ? []
        : [`A guardrail limit is 0 or more, on ${GUARDRAIL_NAMES.join(", ")}: not ${name} = ${String(limit)}`],
    ),
  ];
  if (problems.length > 0) throw new EngineError("invalid-comparison", problems.join("; "), problems);
  return { margin, guardrails };
}

/** The results and Comparisons of a Workspace, a JSON file each, in the folder of their Workflow on the branch. */
export class BenchmarkResultStore {
  constructor(private readonly branch: BenchmarkBranch) {}

  private async readAll<T>(folder: string): Promise<T[]> {
    const files = (await this.branch.files(`${folder}/`)).filter((f) => f.path.endsWith(".json"));
    const texts = await this.branch.texts(files.map((f) => f.id));
    return texts.flatMap((text) => {
      try {
        return [JSON.parse(text) as T];
      } catch {
        return []; // A file that can't be read is left out, not the others with it.
      }
    });
  }

  async saveResult(result: BenchmarkResult): Promise<void> {
    if (!FOLDER_NAME.test(result.workflowId)) return;
    await this.branch.write(
      { put: { [`${benchmarkFolder(result.workflowId)}/runs/${result.id}.json`]: JSON.stringify(result, null, 2) } },
      `Measured ${result.workflowId} (Measurement ${result.id.slice(0, 8)})`,
    );
  }

  /** Newest first; the results of one Workflow, or every Workflow's. */
  async results(workflowId?: string): Promise<BenchmarkResult[]> {
    const folders =
      workflowId === undefined ? await this.branch.folders() : FOLDER_NAME.test(workflowId) ? [workflowId] : [];
    const all = (await Promise.all(folders.map((w) => this.readAll<BenchmarkResult>(`${w}/runs`)))).flat();
    return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async result(id: string): Promise<BenchmarkResult | undefined> {
    return (await this.results()).find((r) => r.id === id);
  }

  /** A Comparison is kept with the results of its candidate's Workflow. */
  async saveComparison(comparison: StoredComparison): Promise<void> {
    if (!FOLDER_NAME.test(comparison.candidate.workflowId)) return;
    await this.branch.write(
      {
        put: {
          [`${benchmarkFolder(comparison.candidate.workflowId)}/comparisons/${comparison.id}.json`]: JSON.stringify(
            comparison,
            null,
            2,
          ),
        },
      },
      `Compared two Measurements of ${comparison.candidate.workflowId}`,
    );
  }

  /**
   * Removes the summary of a Measurement and every Comparison that has it as baseline or candidate, as one commit of
   * the branch. Returns the ids of the Comparisons removed.
   */
  async removeResult(id: string, workflowId: string): Promise<string[]> {
    return this.removeResults([id], workflowId);
  }

  /** As `removeResult` for several Measurements of one Workflow, all in one commit. */
  async removeResults(ids: readonly string[], workflowId: string): Promise<string[]> {
    const gone = new Set(ids);
    const uses = (await this.comparisons()).filter((c) => gone.has(c.baseline.id) || gone.has(c.candidate.id));
    // A Comparison is kept in its candidate's Workflow folder (`saveComparison`), which may not be `workflowId`'s.
    const remove = uses
      .filter((c) => FOLDER_NAME.test(c.candidate.workflowId))
      .map((c) => `${benchmarkFolder(c.candidate.workflowId)}/comparisons/${c.id}.json`);
    for (const id of ids) if (await this.result(id)) remove.push(`${benchmarkFolder(workflowId)}/runs/${id}.json`);
    if (remove.length > 0) {
      const message =
        ids.length === 1
          ? `Deleted Measurement ${ids[0]!.slice(0, 8)} of ${workflowId}`
          : `Deleted all ${ids.length} Measurements of ${workflowId}`;
      await this.branch.write({ remove }, message);
    }
    return uses.map((c) => c.id);
  }

  /** Newest first. */
  async comparisons(): Promise<StoredComparison[]> {
    const all = await Promise.all(
      (await this.branch.folders()).map((w) => this.readAll<StoredComparison>(`${w}/comparisons`)),
    );
    return all.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async comparison(id: string): Promise<StoredComparison | undefined> {
    return (await this.comparisons()).find((c) => c.id === id);
  }
}
