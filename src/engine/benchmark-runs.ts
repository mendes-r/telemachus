/** Benchmark Runs: planning the Trials, running each in its Trial repository, grading it and keeping the record. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { BenchmarkRunStore } from "./benchmark-run-store.js";
import { readBenchmark, type Benchmark, type BenchmarkCase } from "./benchmarks.js";
import { grade } from "./grader.js";
import type { Measurements } from "./measurements.js";
import { drivenElsewhere, EngineError, type RunRecord, type Runs } from "./runs.js";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import { createTrialRepository, removeTrialRepository, trialDiff, type TrialRepository } from "./trial-repository.js";
import { listWorkflowVersions } from "./workflow-versions.js";
import type { WorkflowEntry } from "./workflows.js";
import type { WorkspaceGit } from "./workspace-git.js";

export type Side = "baseline" | "candidate";
const SIDES: readonly Side[] = ["baseline", "candidate"];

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
  /** Keeps each Trial repository after its Trial is graded, to look at. */
  keepTrialRepositories?: boolean;
}

export interface TrialRecord {
  case: string;
  side: Side;
  /** `ungraded`: nothing could be said about it; `error` says why. */
  status: "waiting" | "running" | "graded" | "ungraded";
  /** Its Run, once it has one. */
  runId?: string;
  /** From 0 to 1. */
  grade?: number;
  error?: string;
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
  /** Trials per side per Benchmark Case. */
  k: number;
  keepTrialRepositories: boolean;
  status: "running" | "finished" | "failed";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  /** The Telemachus process that drives it. */
  pid: number;
  /** Every Trial planned, in the order they run. */
  trials: TrialRecord[];
}

export interface BenchmarkRunHandle {
  id: string;
  done: Promise<BenchmarkRunRecord>;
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

  constructor(
    private deps: {
      workspaceDir: string;
      git: WorkspaceGit;
      runs: Runs;
      findShell(): string | undefined;
      /** The Workflow file of the working copy, which names the Workflow's versions. */
      workflow(id: string): Promise<WorkflowEntry | undefined>;
      /** Called with the history whenever a Benchmark Run changes. */
      changed(list: BenchmarkRunRecord[]): void;
    },
  ) {
    this.store = new BenchmarkRunStore(deps.workspaceDir);
  }

  async start(request: BenchmarkRunRequest): Promise<BenchmarkRunHandle> {
    const shell = this.deps.findShell();
    if (!shell) throw new EngineError("missing-shell", MISSING_SHELL_MESSAGE);
    const benchmark = await readBenchmark(this.deps.git, request.benchmark);
    const files = {
      baseline: await this.workflowFile(request.baseline),
      candidate: await this.workflowFile(request.candidate),
    };
    const record: BenchmarkRunRecord = {
      id: randomUUID(),
      benchmark: benchmark.id,
      benchmarkCommit: benchmark.commit,
      baseline: { workflowId: request.baseline.workflowId, version: request.baseline.version },
      candidate: { workflowId: request.candidate.workflowId, version: request.candidate.version },
      k: 1,
      keepTrialRepositories: request.keepTrialRepositories === true,
      status: "running",
      startedAt: new Date().toISOString(),
      pid: process.pid,
      trials: benchmark.cases.flatMap((c) =>
        SIDES.map((side): TrialRecord => ({ case: c.id, side, status: "waiting" })),
      ),
    };
    await this.store.save(record);
    const done = this.drive(record, benchmark, files, shell);
    this.live.set(record.id, { record, done });
    await this.publish();
    return { id: record.id, done };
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
      for (const trial of record.trials) {
        // The engine is closing: what is left is failed when Telemachus is next opened.
        if (this.closed) break;
        const found = benchmark.cases.find((c) => c.id === trial.case)!;
        await this.runTrial(record, trial, found, files[trial.side], shell);
      }
      if (!this.closed) record.status = "finished";
    } catch (e) {
      record.status = "failed";
      record.error = messageOf(e);
    }
    if (record.status !== "running") record.finishedAt = new Date().toISOString();
    await this.store.save(record);
    this.live.delete(record.id);
    await this.publish();
    return record;
  }

  private async runTrial(
    record: BenchmarkRunRecord,
    trial: TrialRecord,
    benchmarkCase: BenchmarkCase,
    workflowFile: string,
    shell: string,
  ): Promise<void> {
    const { workspaceDir, git, runs } = this.deps;
    const { workflowId, version } = record[trial.side];
    const runId = randomUUID();
    trial.status = "running";
    let repository: TrialRepository | undefined;
    try {
      repository = await createTrialRepository(workspaceDir, git, {
        id: runId,
        caseCommit: benchmarkCase.commit,
        version,
        workflowFile,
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
      await this.save(record);
      let run: RunRecord = await handle.done;
      // Nothing will ever resume a Trial.
      const stopped = run.pendingResume?.reason;
      if (run.status === "paused") run = await runs.cancel(runId);
      trial.measurements = run.measurements;
      trial.diff = await trialDiff(workspaceDir, repository);
      if (run.status !== "succeeded") {
        trial.status = "ungraded";
        trial.error = stopped ?? run.error ?? `The Run was ${run.status}`;
      } else {
        const hidden = await Promise.all(
          benchmarkCase.hidden.map(async (f) => ({ path: f.path, mode: f.mode, content: await git.blobBytes(f.id) })),
        );
        const result = await grade(benchmarkCase.grader, {
          directory: join(workspaceDir, repository.path),
          hidden,
          shell,
        });
        trial.grade = result.grade;
        trial.graderOutput = result.output;
        trial.status = "graded";
      }
    } catch (e) {
      trial.status = "ungraded";
      trial.error = messageOf(e);
    }
    if (repository && !record.keepTrialRepositories) {
      await removeTrialRepository(workspaceDir, repository.path);
      delete trial.repository;
    }
    await this.save(record);
  }

  private async save(record: BenchmarkRunRecord) {
    await this.store.save(record);
    await this.publish();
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
