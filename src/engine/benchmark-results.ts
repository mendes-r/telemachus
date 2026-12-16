/**
 * What a Benchmark Run keeps beyond its local record (ADR 0018), and what a Comparison of two of them keeps: small
 * files under `.telemachus/benchmark-results/<workflow>/`, which the Designer may commit. The Trials stay in the
 * Benchmark Run's own record, and nothing here is ever laid into a Trial repository.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CaseHashes } from "./benchmark-hashes.js";
import type { BenchmarkRunRecord, MeasuredSide } from "./benchmark-run-record.js";
import { BENCHMARK_RESULTS_DIR } from "./benchmarks.js";
import type { Measure, Measurements } from "./measurements.js";
import { EngineError } from "./runs.js";
import { compare, type Comparison, type GuardrailLimits, type GuardrailName } from "./verdict.js";

/** What one Benchmark Case came to in a Benchmark Run. */
export interface ResultCase {
  case: string;
  /** The mean grade of the Trials that have one, from 0 to 1: the share of passes for a Grader that passes or fails. */
  passRate?: number;
  /** By Trial number, `null` for a Trial with no grade. */
  grades: (number | null)[];
  /** What each graded Trial's Run measured, for the Guardrails of a Comparison. */
  measures: Measurements[];
}

/** A Benchmark Run of one Setup, as it is kept to be compared later. */
export interface BenchmarkResult {
  /** The id of the Benchmark Run it summarizes, whose record holds the Trials. */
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
  validityNotes: string[];
}

/** Which Benchmark Run a Comparison set side by side, as it was when they were compared. */
export interface ResultRef {
  id: string;
  workflowId: string;
  setup: string;
  version?: string;
  startedAt: string;
}

export type ExclusionReason = "case-changed" | "grader-changed" | "only-baseline" | "only-candidate";

/** A Comparison of two Benchmark Runs, kept with the Margin and Guardrails it used. */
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
  /** Set on a Benchmark Run recorded with two sides: kept as it was, never compared again. Its `id` is the Benchmark Run's. */
  legacy?: true;
  comparison: Comparison;
}

const FOLDER = /^[\w][\w.-]*$/;
const GUARDRAIL_NAMES: readonly GuardrailName[] = ["cost", "turns", "duration", "visits"];

/** The summary of a finished Benchmark Run of one Setup. */
export function summarize(run: BenchmarkRunRecord): BenchmarkResult {
  const { measured } = run;
  if (!measured?.setup || !measured.workflowFile) throw new Error(`Benchmark Run ${run.id} measured no Setup`);
  const cases = [...new Set(run.trials.map((t) => t.case))].map((id): ResultCase => {
    const trials = run.trials.filter((t) => t.case === id).sort((a, b) => a.number - b.number);
    const graded = trials.flatMap((t) => (t.grade === undefined ? [] : [t.grade]));
    return {
      case: id,
      ...(graded.length ? { passRate: graded.reduce((a, b) => a + b, 0) / graded.length } : {}),
      grades: trials.map((t) => t.grade ?? null),
      measures: trials.flatMap((t) => (t.grade !== undefined && t.measurements ? [t.measurements] : [])),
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
    validityNotes: run.validityNotes ?? [],
  };
}

const refOf = ({ id, workflowId, setup, version, startedAt }: BenchmarkResult): ResultRef => ({
  id,
  workflowId,
  setup,
  ...(version ? { version } : {}),
  startedAt,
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

/** A legacy two-sided Benchmark Run as a Comparison; undefined while it has no Verdict (running, failed, collecting). */
export function legacyComparison(run: BenchmarkRunRecord): StoredComparison | undefined {
  const { baseline, candidate, comparison } = run;
  if (!baseline || !candidate || !comparison || run.status !== "finished") return undefined;
  const ref = (side: MeasuredSide): ResultRef => ({
    id: run.id,
    workflowId: side.workflowId,
    setup: side.setup ?? "",
    ...(side.version ? { version: side.version } : {}),
    startedAt: run.startedAt,
  });
  return {
    id: run.id,
    benchmark: run.benchmark,
    baseline: ref(baseline),
    candidate: ref(candidate),
    margin: run.margin ?? 0.1,
    ...(run.guardrails ? { guardrails: run.guardrails } : {}),
    createdAt: run.finishedAt ?? run.startedAt,
    excluded: [],
    ...(comparison.verdict === "cant-tell" ? { tooFewPairs: true as const } : {}),
    legacy: true,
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

/** The results and Comparisons of a Workspace, a JSON file each, in a folder per Workflow. */
export class BenchmarkResultStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, BENCHMARK_RESULTS_DIR);
  }

  private async write(folder: string, id: string, value: unknown): Promise<void> {
    await mkdir(folder, { recursive: true });
    const file = join(folder, `${id}.json`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(value, null, 2));
    await rename(tmp, file);
  }

  private async readAll<T>(folder: string): Promise<T[]> {
    const names = await readdir(folder).catch(() => []);
    const read = await Promise.all(
      names
        .filter((n) => n.endsWith(".json"))
        .map((n) =>
          readFile(join(folder, n), "utf8")
            .then((text) => [JSON.parse(text) as T])
            .catch(() => []),
        ),
    );
    return read.flat();
  }

  private async workflows(): Promise<string[]> {
    const entries = await readdir(this.dir, { withFileTypes: true }).catch(() => []);
    return entries.filter((e) => e.isDirectory() && FOLDER.test(e.name)).map((e) => e.name);
  }

  async saveResult(result: BenchmarkResult): Promise<void> {
    if (!FOLDER.test(result.workflowId)) return;
    await this.write(join(this.dir, result.workflowId), result.id, result);
  }

  /** Newest first; the results of one Workflow, or every Workflow's. */
  async results(workflowId?: string): Promise<BenchmarkResult[]> {
    const folders = workflowId === undefined ? await this.workflows() : FOLDER.test(workflowId) ? [workflowId] : [];
    const all = (await Promise.all(folders.map((w) => this.readAll<BenchmarkResult>(join(this.dir, w))))).flat();
    return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async result(id: string): Promise<BenchmarkResult | undefined> {
    return (await this.results()).find((r) => r.id === id);
  }

  /** A Comparison is kept with the results of its candidate's Workflow. */
  async saveComparison(comparison: StoredComparison): Promise<void> {
    if (!FOLDER.test(comparison.candidate.workflowId)) return;
    await this.write(join(this.dir, comparison.candidate.workflowId, "comparisons"), comparison.id, comparison);
  }

  /** Newest first. */
  async comparisons(): Promise<StoredComparison[]> {
    const all = await Promise.all(
      (await this.workflows()).map((w) => this.readAll<StoredComparison>(join(this.dir, w, "comparisons"))),
    );
    return all.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async comparison(id: string): Promise<StoredComparison | undefined> {
    return (await this.comparisons()).find((c) => c.id === id);
  }
}
