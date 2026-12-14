/** Benchmark Runs: planning the Trials, running each in its Trial repository, grading it and keeping the record. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { incompatibilities } from "./benchmark-compatibility.js";
import { BenchmarkRunStore } from "./benchmark-run-store.js";
import { readBenchmark, type Benchmark, type BenchmarkCase } from "./benchmarks.js";
import { checkGraders, type GraderCheck } from "./grader-check.js";
import { grade, hiddenFiles } from "./grader.js";
import type { ResolvedModel } from "./model-profile.js";
import { runState } from "./run-state.js";
import type { Measurements } from "./measurements.js";
import { drivenElsewhere, EngineError, type RunRecord, type Runs } from "./runs.js";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import { createTrialRepository, removeTrialRepository, trialDiff, type TrialRepository } from "./trial-repository.js";
import { listWorkflowVersions } from "./workflow-versions.js";
import type { WorkflowEntry } from "./workflows.js";
import { compare, type Comparison, type GuardrailLimits, type GuardrailName } from "./verdict.js";
import type { WorkspaceGit } from "./workspace-git.js";

export type Side = "baseline" | "candidate";
const SIDES: readonly Side[] = ["baseline", "candidate"];

const DEFAULT_K = 5;
const DEFAULT_MARGIN = 0.05;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 8;
const GUARDRAIL_NAMES: readonly GuardrailName[] = ["cost", "turns", "duration", "visits"];

/** One side of a comparison: a Workflow Version. */
export interface BenchmarkSide {
  workflowId: string;
  /** The commit of the Workflow Version, as `workflowVersions` lists it. */
  version: string;
}

export interface BenchmarkRunRequest {
  benchmark: string;
  baseline: BenchmarkSide;
  candidate: BenchmarkSide;
  /** Trials per side per Benchmark Case; 5 by default. */
  k?: number;
  /** The smallest gain worth having, on the grades' scale: 0.05, the default, is 5 points. */
  margin?: number;
  /** How many Trials run at once, 1 to 8; 2 by default. */
  concurrency?: number;
  /** The most the candidate may cost or take above the baseline, as a share of it. None by default. */
  guardrails?: GuardrailLimits;
  /** Keeps each Trial repository after its Trial is graded, to look at. */
  keepTrialRepositories?: boolean;
}

/**
 * `failed` (the Run failed) and `exhausted` (a Step ran out of attempts) are the Workflow's doing and grade 0. The others
 * leave the Trial ungraded: `infrastructure` (the Provider or the machine failed, twice), `limit` (a subscription limit
 * stopped it) and `cancelled` (the Operator ended its Run).
 */
export type TrialErrorKind = "failed" | "exhausted" | "infrastructure" | "limit" | "cancelled";

export interface TrialRecord {
  case: string;
  side: Side;
  /** Which of its side's K Trials on the Case it is, from 1. */
  number: number;
  /** `ungraded`: nothing could be said about it; `errorKind` and `error` say why. */
  status: "waiting" | "running" | "graded" | "ungraded";
  /** Its Run, once it has one. */
  runId?: string;
  /** From 0 to 1. */
  grade?: number;
  /** Why it has no grade, or why its grade is 0 without the Grader having run. */
  errorKind?: TrialErrorKind;
  error?: string;
  /** The attempt an infrastructure failure ended, which this one replaces. */
  retried?: { runId?: string; error: string; measurements?: Measurements };
  /** What it changed against the Case commit. */
  diff?: string;
  graderOutput?: string;
  measurements?: Measurements;
  /** Its Trial repository, relative to the Workspace root, while it exists. */
  repository?: string;
}

export interface BenchmarkRunRecord {
  id: string;
  benchmark: string;
  /** The commit the Benchmark was read at. */
  benchmarkCommit: string;
  baseline: BenchmarkSide;
  candidate: BenchmarkSide;
  /** Trials per side per Benchmark Case. K, the margin and the concurrency are fixed at the start. */
  k: number;
  margin: number;
  concurrency: number;
  /** The guardrail limits set at the start, if any. */
  guardrails?: GuardrailLimits;
  /** What each side's Steps resolved to, by Step id, once a Trial of the side has started. */
  models?: Partial<Record<Side, Record<string, ResolvedModel>>>;
  keepTrialRepositories: boolean;
  status: "running" | "finished" | "failed";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  /** The Telemachus process that drives it. */
  pid: number;
  /** Every Trial planned, in the order they start. */
  trials: TrialRecord[];
  /** What the grades say, once no more Trials are to run. */
  comparison?: Comparison;
  /** The Benchmark Cases without a reference: nothing shows that they can be solved. */
  unreferenced?: string[];
  /** The Benchmark Cases every graded Trial of both sides failed: check them before blaming a Workflow. */
  suspect?: string[];
}

export interface BenchmarkRunHandle {
  id: string;
  done: Promise<BenchmarkRunRecord>;
}

function settingsOf(request: BenchmarkRunRequest) {
  const { k = DEFAULT_K, margin = DEFAULT_MARGIN, concurrency = DEFAULT_CONCURRENCY } = request;
  const problems = [
    ...(Number.isInteger(k) && k >= 1 ? [] : ["K must be a whole number, 1 or more"]),
    ...(Number.isFinite(margin) && margin >= 0 && margin <= 1 ? [] : ["The margin must be from 0 to 1"]),
    ...(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= MAX_CONCURRENCY
      ? []
      : [`Trials at once must be a whole number from 1 to ${MAX_CONCURRENCY}`]),
    ...Object.entries(request.guardrails ?? {}).flatMap(([name, limit]) =>
      GUARDRAIL_NAMES.includes(name as GuardrailName) && Number.isFinite(limit) && limit >= 0
        ? []
        : [`A guardrail limit is 0 or more, on ${GUARDRAIL_NAMES.join(", ")}: not ${name} = ${String(limit)}`],
    ),
  ];
  if (problems.length > 0) throw new EngineError("invalid-benchmark-run", problems.join("; "), problems);
  const { guardrails } = request;
  return { k, margin, concurrency, ...(guardrails && Object.keys(guardrails).length > 0 ? { guardrails } : {}) };
}

/** Gives the Benchmark Run its comparison and its suspect Cases, from the grades it has. */
function conclude(record: BenchmarkRunRecord, benchmark: Benchmark) {
  const grades = benchmark.cases.map((c) => {
    const graded = (side: Side) =>
      record.trials.filter((t) => t.case === c.id && t.side === side && t.grade !== undefined);
    const of = (side: Side) => graded(side).map((t) => t.grade!);
    // A Trial graded 0 because its Run failed is measured like any other; one with no grade is not.
    const measured = (side: Side) => graded(side).flatMap((t) => (t.measurements ? [t.measurements] : []));
    return {
      case: c.id,
      baseline: of("baseline"),
      candidate: of("candidate"),
      measured: { baseline: measured("baseline"), candidate: measured("candidate") },
    };
  });
  record.comparison = compare(grades, record);
  record.suspect = grades
    .filter((g) => g.baseline.length > 0 && g.candidate.length > 0)
    .filter((g) => [...g.baseline, ...g.candidate].every((grade) => grade === 0))
    .map((g) => g.case);
}

const STOPPED = "Telemachus stopped while this Benchmark Run was going";

const messageOf = (e: unknown) =>
  e instanceof EngineError && e.problems.length > 0
    ? [e.message, ...e.problems.filter((p) => !e.message.includes(p))].join("; ")
    : e instanceof Error
      ? e.message
      : String(e);

export class BenchmarkRuns {
  private readonly store: BenchmarkRunStore;
  private live = new Map<string, { record: BenchmarkRunRecord; done: Promise<BenchmarkRunRecord> }>();
  private closed = false;
  /** The last save asked for, so that Trials finishing together are saved one after another, in order. */
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private deps: {
      workspaceDir: string;
      git: WorkspaceGit;
      runs: Runs;
      findShell(): string | undefined;
      /** The Workflow file of the working copy, which names the Workflow's versions. */
      workflow(id: string): Promise<WorkflowEntry | undefined>;
      /** From 0 to 1, for the order of the Trials. */
      random(): number;
      /** Called with the history whenever a Benchmark Run changes. */
      changed(list: BenchmarkRunRecord[]): void;
    },
  ) {
    this.store = new BenchmarkRunStore(deps.workspaceDir);
  }

  private shell(): string {
    const shell = this.deps.findShell();
    if (!shell) throw new EngineError("missing-shell", MISSING_SHELL_MESSAGE);
    return shell;
  }

  /** Checks a committed Benchmark's Graders, spending nothing. */
  async check(id: string): Promise<GraderCheck> {
    const shell = this.shell();
    const benchmark = await readBenchmark(this.deps.git, id);
    return checkGraders(this.deps.workspaceDir, this.deps.git, shell, benchmark);
  }

  async start(request: BenchmarkRunRequest): Promise<BenchmarkRunHandle> {
    const settings = settingsOf(request);
    const shell = this.shell();
    const benchmark = await readBenchmark(this.deps.git, request.benchmark);
    const files = {
      baseline: await this.workflowFile(request.baseline),
      candidate: await this.workflowFile(request.candidate),
    };
    await this.checkCompatibility(benchmark, request, files);
    const { cases } = await checkGraders(this.deps.workspaceDir, this.deps.git, shell, benchmark);
    const failures = cases.flatMap((c) => c.problems.map((problem) => `${c.case}: ${problem}`));
    if (failures.length > 0)
      throw new EngineError(
        "grader-check-failed",
        `Nothing was run. The Grader check failed: ${failures.join("; ")}`,
        failures,
      );
    const record: BenchmarkRunRecord = {
      id: randomUUID(),
      benchmark: benchmark.id,
      benchmarkCommit: benchmark.commit,
      baseline: { workflowId: request.baseline.workflowId, version: request.baseline.version },
      candidate: { workflowId: request.candidate.workflowId, version: request.candidate.version },
      ...settings,
      keepTrialRepositories: request.keepTrialRepositories === true,
      unreferenced: cases.filter((c) => !c.referenced && !c.unchecked).map((c) => c.case),
      status: "running",
      startedAt: new Date().toISOString(),
      pid: process.pid,
      trials: this.plan(benchmark, settings.k),
    };
    await this.store.save(record);
    const done = this.drive(record, benchmark, files, shell);
    this.live.set(record.id, { record, done });
    await this.publish();
    return { id: record.id, done };
  }

  /** Refuses the start, listing every way in which either side's Workflow doesn't match the Benchmark. */
  private async checkCompatibility(benchmark: Benchmark, request: BenchmarkRunRequest, files: Record<Side, string>) {
    const problems: string[] = [];
    for (const side of SIDES) {
      const found = await incompatibilities(this.deps.git, benchmark, request[side], files[side]);
      const named = `${side === "baseline" ? "Baseline" : "Candidate"} "${request[side].workflowId}"`;
      problems.push(...found.map((problem) => `${named}: ${problem}`));
    }
    if (problems.length > 0)
      throw new EngineError(
        "incompatible-benchmark-run",
        `Nothing was run. The Workflows and the Benchmark don't match: ${problems.join("; ")}`,
        problems,
      );
  }

  /** `list` in an order drawn from the random source. */
  private shuffled<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.deps.random() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }

  /**
   * Cases × 2 × K Trials in random order, the two sides interleaved: each Trial of one side starts next to the other
   * side's Trial of the same Case, so that what drifts over time hits both alike.
   */
  private plan(benchmark: Benchmark, k: number): TrialRecord[] {
    const pairs = benchmark.cases.flatMap((c) => Array.from({ length: k }, (_, i) => ({ case: c.id, number: i + 1 })));
    return this.shuffled(pairs).flatMap((pair) =>
      this.shuffled(SIDES).map((side): TrialRecord => ({ ...pair, side, status: "waiting" })),
    );
  }

  /** The Workflow file of one side, once its version is known to be a committed Workflow Version of it. */
  private async workflowFile({ workflowId, version }: BenchmarkSide): Promise<string> {
    const entry = await this.deps.workflow(workflowId);
    if (!entry?.file) throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" in this Workspace`);
    const versions = await listWorkflowVersions(this.deps.git, entry.file);
    if (!versions.some((v) => v.commit === version))
      throw new EngineError(
        "unknown-workflow-version",
        versions.length === 0
          ? `Workflow "${workflowId}" has no Workflow Version. Commit it, then start again.`
          : `"${version}" is not a Workflow Version of Workflow "${workflowId}"`,
      );
    return entry.file;
  }

  private async drive(
    record: BenchmarkRunRecord,
    benchmark: Benchmark,
    files: Record<Side, string>,
    shell: string,
  ): Promise<BenchmarkRunRecord> {
    try {
      let next = 0;
      const work = async () => {
        // The engine is closing: what is left is failed when Telemachus is next opened.
        while (!this.closed && next < record.trials.length) {
          const trial = record.trials[next++]!;
          const found = benchmark.cases.find((c) => c.id === trial.case)!;
          await this.runTrial(record, trial, found, files[trial.side], shell);
        }
      };
      const workers = await Promise.allSettled(Array.from({ length: record.concurrency }, work));
      const broken = workers.find((w) => w.status === "rejected");
      if (broken) throw broken.reason;
      if (!this.closed) {
        record.status = "finished";
        conclude(record, benchmark);
      }
    } catch (e) {
      record.status = "failed";
      record.error = messageOf(e);
    }
    if (record.status !== "running") record.finishedAt = new Date().toISOString();
    await this.save(record);
    this.live.delete(record.id);
    await this.publish();
    return record;
  }

  /** Runs a Trial and grades it, once more if the infrastructure failed it the first time. */
  private async runTrial(
    record: BenchmarkRunRecord,
    trial: TrialRecord,
    benchmarkCase: BenchmarkCase,
    workflowFile: string,
    shell: string,
  ): Promise<void> {
    trial.status = "running";
    await this.attempt(record, trial, benchmarkCase, workflowFile, shell);
    if (trial.errorKind === "infrastructure" && !this.closed) {
      const { runId, error, measurements, case: id, side, number } = trial;
      for (const key of Object.keys(trial)) delete trial[key as keyof TrialRecord];
      const retried = { runId, error: error!, measurements };
      Object.assign(trial, { case: id, side, number, status: "running", retried });
      await this.attempt(record, trial, benchmarkCase, workflowFile, shell);
    }
    await this.save(record);
  }

  /** One Run of a Trial, in a Trial repository made for it. */
  private async attempt(
    record: BenchmarkRunRecord,
    trial: TrialRecord,
    benchmarkCase: BenchmarkCase,
    workflowFile: string,
    shell: string,
  ): Promise<void> {
    const { workspaceDir, git, runs } = this.deps;
    const { workflowId, version } = record[trial.side];
    const runId = randomUUID();
    const ungraded = (errorKind: TrialErrorKind, error: string) => {
      trial.status = "ungraded";
      trial.errorKind = errorKind;
      trial.error = error;
    };
    const failed = (errorKind: TrialErrorKind, error: string) => {
      trial.status = "graded";
      trial.grade = 0;
      trial.errorKind = errorKind;
      trial.error = error;
    };
    let repository: TrialRepository | undefined;
    try {
      repository = await createTrialRepository(workspaceDir, git, {
        id: runId,
        commit: benchmarkCase.commit,
        overlay: { version, workflowFile },
      });
      trial.repository = repository.path;
      const handle = await runs.startTrial({
        id: runId,
        workflowId,
        version,
        inputs: benchmarkCase.inputs,
        benchmarkRunId: record.id,
        repository: repository.path,
      });
      trial.runId = runId;
      (record.models ??= {})[trial.side] ??= (await runs.get(runId))!.models;
      await this.save(record);
      let run: RunRecord = await handle.done;
      const pause = run.status === "paused" ? runState(run.events).pause : undefined;
      // Nothing will ever resume a Trial.
      if (run.status === "paused") run = await runs.cancel(runId);
      trial.measurements = run.measurements;
      trial.diff = await trialDiff(workspaceDir, repository);
      const reason = pause && "reason" in pause ? pause.reason : undefined;
      if (pause?.kind === "exhausted") failed("exhausted", pause.reason);
      else if (pause) ungraded("limit", reason ?? "The Run paused");
      else if (run.status === "failed" && run.trial?.infrastructureFailure) ungraded("infrastructure", run.error!);
      else if (run.status === "failed") failed("failed", run.error!);
      else if (run.status !== "succeeded") ungraded("cancelled", "The Run was cancelled");
      else {
        const result = await grade(benchmarkCase.grader, {
          directory: join(workspaceDir, repository.path),
          hidden: await hiddenFiles(git, benchmarkCase),
          shell,
          events: run.events,
        });
        trial.grade = result.grade;
        trial.graderOutput = result.output;
        trial.status = "graded";
      }
    } catch (e) {
      ungraded("infrastructure", messageOf(e));
    }
    if (repository && !record.keepTrialRepositories) {
      await removeTrialRepository(workspaceDir, repository.path);
      delete trial.repository;
    }
  }

  private save(record: BenchmarkRunRecord): Promise<void> {
    const saved = this.saving.then(async () => {
      await this.store.save(record);
      await this.publish();
    });
    this.saving = saved.catch(() => {});
    return saved;
  }

  private async publish() {
    if (!this.closed) this.deps.changed(await this.list());
  }

  async get(id: string): Promise<BenchmarkRunRecord | undefined> {
    const live = this.live.get(id);
    return live ? structuredClone(live.record) : this.store.get(id);
  }

  async list(): Promise<BenchmarkRunRecord[]> {
    const stored = await this.store.list();
    return stored.map((r) => {
      const live = this.live.get(r.id);
      return live ? structuredClone(live.record) : r;
    });
  }

  /** Resolves once no Benchmark Run is going and every record is saved. */
  async idle(): Promise<void> {
    while (this.live.size > 0) await Promise.allSettled([...this.live.values()].map((l) => l.done));
  }

  /** Starts no more Trials. */
  close(): void {
    this.closed = true;
  }

  /** Fails every Benchmark Run left going by a Telemachus that has since stopped, and removes its Trial repositories. */
  async recover(): Promise<void> {
    for (const record of await this.store.list()) {
      if (record.status !== "running" || drivenElsewhere(record.pid)) continue;
      for (const trial of record.trials) {
        if (trial.status !== "waiting" && trial.status !== "running") continue;
        trial.status = "ungraded";
        trial.errorKind = "infrastructure";
        trial.error = STOPPED;
        if (trial.repository && !record.keepTrialRepositories) {
          await removeTrialRepository(this.deps.workspaceDir, trial.repository);
          delete trial.repository;
        }
      }
      record.status = "failed";
      record.error = STOPPED;
      record.finishedAt = new Date().toISOString();
      await this.store.save(record);
    }
  }
}
