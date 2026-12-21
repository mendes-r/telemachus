/**
 * Measurements: starting one once nothing refuses it, running its Trials under the concurrency limit, stopping it and
 * keeping its record. What refuses one, its order, its budget, its pauses and its Trials are each a module of their own.
 */
import { randomUUID } from "node:crypto";
import { checkBudget } from "./benchmark-budget.js";
import { conclude } from "./benchmark-conclusion.js";
import { checkJudges, judgeMismatches } from "./benchmark-judge-rules.js";
import type { BenchmarkBranch } from "./benchmark-branch.js";
import { halt, resumed, type Clock, type Going } from "./benchmark-pauses.js";
import { planTrials } from "./benchmark-planning.js";
import { recoverMeasurements } from "./benchmark-recovery.js";
import {
  type BenchmarkCheck,
  type MeasurementHandle,
  type MeasurementRecord,
  type BenchmarkSide,
  type MeasureRequest,
  type MeasuredSide,
  type Side,
  ALL_SIDES,
} from "./measurement-record.js";
import {
  BenchmarkResultStore,
  compareResults,
  comparisonSettings,
  summarize,
  type BenchmarkResult,
  type StoredComparison,
} from "./benchmark-results.js";
import type { GuardrailLimits } from "./verdict.js";
import { MeasurementStore } from "./measurement-store.js";
import { caseHashes } from "./benchmark-hashes.js";
import { removeTrialRepository } from "./trial-repository.js";
import { messageOf, runTrial, type TrialHost } from "./benchmark-trials.js";
import { checkSides, settingsOf, sideMismatches, sideSetup, type SideEvidence } from "./benchmark-validation.js";
import { fitting, type ExcludedCase } from "./benchmark-compatibility.js";
import { readBenchmark, type Benchmark, type BenchmarkSource } from "./benchmarks.js";
import type { Sandbox } from "./confinement.js";
import { calibrationOf, calibrationProblems, type Calibration } from "./calibration.js";
import { checkGraders } from "./grader-check.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import { EngineError, type Runs } from "./runs.js";
import { keepSetup, keptSetup, matchingVersion, setupAt, type Setup, type StoredSetup } from "./setup.js";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import { checkOperator, operatorProblems } from "./simulated-operator.js";
import { validityNotes } from "./validity-notes.js";

/** How far a Benchmark's judges can be trusted, by its Calibration Labels; nothing without a Judge Grader. */
const calibrationFor = ({ judges, labels, thresholds }: Benchmark): Calibration | undefined =>
  judges.length ? calibrationOf(labels, judges, thresholds) : undefined;

export { systemClock, type Clock } from "./benchmark-pauses.js";
export type * from "./measurement-record.js";

export class MeasurementService {
  private readonly store: MeasurementStore;
  private readonly results: BenchmarkResultStore;
  private live = new Map<string, Going>();
  private closed = false;
  /** The last save asked for, so that Trials finishing together are saved one after another, in order. */
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private deps: SideEvidence & {
      workspaceDir: string;
      /** The branch the Benchmarks are kept on, and what they are read against. */
      branch: BenchmarkBranch;
      source: BenchmarkSource;
      runs: Runs;
      findShell(): string | undefined;
      /** What confines the Trials. */
      sandbox: Sandbox;
      /** What runs a judge, says whether it can, and counts what it and the Steps spend. */
      catalog: ProviderCatalog;
      clock: Clock;
      /** From 0 to 1, for the order of the Trials. */
      random(): number;
      /** Called with the history whenever a Measurement changes. */
      changed(list: MeasurementRecord[]): void;
    },
  ) {
    this.store = new MeasurementStore(deps.workspaceDir);
    this.results = new BenchmarkResultStore(deps.branch);
  }

  /** Confines a Trial repository of a Benchmark, for a Trial or its Grader. */
  private confining({ allowedHosts, allowedEnv }: Benchmark) {
    return (repository: string, alias?: string) =>
      this.deps.sandbox.confine({
        workspaceDir: this.deps.workspaceDir,
        repository,
        ...(alias === undefined ? {} : { alias }),
        hosts: allowedHosts,
        variables: allowedEnv,
      });
  }

  private shell(): string {
    const shell = this.deps.findShell();
    if (!shell) throw new EngineError("missing-shell", MISSING_SHELL_MESSAGE);
    return shell;
  }

  /**
   * Checks a Workflow's Benchmark's Graders, and that the Setup given could be measured on it: what a start checks
   * before it spends anything.
   */
  async check(
    id: string,
    sides: Partial<Record<Side, BenchmarkSide>> = {},
    { unconfined = false }: { unconfined?: boolean } = {},
  ): Promise<BenchmarkCheck> {
    const shell = this.shell();
    const whole = await readBenchmark(this.deps.source, id);
    const mismatches = await sideMismatches(this.deps, whole, sides);
    let benchmark = whole;
    const excluded: ExcludedCase[] = [];
    if (sides.setup && mismatches.length === 0) {
      const setup = await sideSetup(this.deps, sides.setup);
      const fits = fitting(whole, sides.setup.workflowId, setup);
      benchmark = fits.benchmark;
      excluded.push(...fits.excluded);
      mismatches.push(...(await judgeMismatches(this.deps, benchmark.judges)));
      mismatches.push(...(await operatorProblems(this.deps.catalog, benchmark, [setup])));
    }
    const uncommitted: BenchmarkCheck["uncommitted"] = {};
    for (const side of ALL_SIDES) {
      const file =
        sides[side] && sides[side].commit === undefined && (await this.deps.workflow(sides[side].workflowId))?.file;
      if (file) uncommitted[side] = await this.deps.uncommitted(file);
    }
    const calibration = calibrationFor(benchmark);
    const unconfinable = await this.deps.sandbox.unavailable();
    const commands = unconfined
      ? { run: true }
      : unconfinable === undefined
        ? { run: true, confine: this.confining(benchmark) }
        : { run: false };
    return {
      ...(await checkGraders(this.deps.workspaceDir, this.deps.git, shell, benchmark, commands)),
      mismatches,
      excluded,
      uncommitted,
      ...(calibration ? { calibration } : {}),
      ...(unconfinable === undefined ? {} : { unconfinable }),
    };
  }

  /** Starts a Measurement of one Setup: it compares nothing, and keeps a summary to be compared with later. */
  measure(request: MeasureRequest): Promise<MeasurementHandle> {
    const { workflowId, commit } = request;
    return this.begin(
      request,
      { setup: { workflowId, ...(commit === undefined ? {} : { commit }) } },
      settingsOf(request),
    );
  }

  private async begin(
    request: Pick<MeasureRequest, "workflowId" | "keepTrialRepositories" | "unconfined" | "collectLabels">,
    sides: Partial<Record<Side, BenchmarkSide>>,
    settings: ReturnType<typeof settingsOf>,
  ): Promise<MeasurementHandle> {
    const shell = this.shell();
    const unconfined = request.unconfined === true;
    const unconfinable = unconfined ? undefined : await this.deps.sandbox.unavailable();
    if (unconfinable !== undefined)
      throw new EngineError(
        "confinement-unavailable",
        `Nothing was run. Trials can't be confined on this machine. ${unconfinable} Or choose to run unconfined.`,
        [unconfinable],
      );
    const whole = await readBenchmark(this.deps.source, request.workflowId);
    // What each side is, as the working copy has it now: nothing edited after this reaches a Trial.
    const names = Object.keys(sides) as Side[];
    const setups: Partial<Record<Side, Setup>> = {};
    for (const side of names) setups[side] = await sideSetup(this.deps, sides[side]!);
    checkSides(whole, sides, setups);
    // A Case whose Run Inputs the Setup can't be given is listed on the record and left out of its Trials.
    const { benchmark, excluded } = fitting(whole, request.workflowId, setups.setup!);
    checkOperator(await operatorProblems(this.deps.catalog, benchmark, Object.values(setups)));
    await checkJudges(this.deps, benchmark.judges);
    const calibration = calibrationFor(benchmark);
    const uncalibrated = calibration && !request.collectLabels ? calibrationProblems(calibration) : [];
    if (uncalibrated.length > 0)
      throw new EngineError(
        "uncalibrated-judge",
        `Nothing was run. ${uncalibrated.join("; ")}. To get results to label, start it as only collecting them.`,
        uncalibrated,
      );
    if (settings.budget !== undefined) checkBudget((m) => this.deps.catalog.countsInUsd(m), setups, benchmark.judges);
    const confine = unconfined ? undefined : this.confining(benchmark);
    const { cases } = await checkGraders(this.deps.workspaceDir, this.deps.git, shell, benchmark, {
      run: true,
      ...(confine ? { confine } : {}),
    });
    const failures = cases.flatMap((c) => c.problems.map((problem) => `${c.case}: ${problem}`));
    if (failures.length > 0)
      throw new EngineError(
        "grader-check-failed",
        `Nothing was run. The Grader check failed: ${failures.join("; ")}`,
        failures,
      );
    const id = randomUUID();
    const measured = async (side: Side): Promise<MeasuredSide> => {
      const setup = setups[side]!;
      const { commit } = sides[side]!;
      // A Setup read from a commit is that commit's, whether or not the commit changed the Workflow file.
      const version =
        commit === undefined ? await matchingVersion(this.deps.git, setup) : await this.deps.git.resolveCommit(commit);
      return {
        workflowId: sides[side]!.workflowId,
        workflowFile: setup.workflowFile,
        setup: setup.hash,
        ...(version && commit !== undefined ? { commit: version } : {}),
        ...(version ? { version } : {}),
      };
    };
    const record: MeasurementRecord = {
      id,
      benchmark: benchmark.id,
      benchmarkCommit: benchmark.commit,
      measured: await measured("setup"),
      caseHashes: caseHashes(benchmark),
      ...(excluded.length > 0 ? { excluded } : {}),
      ...settings,
      keepTrialRepositories: request.keepTrialRepositories === true,
      ...(unconfined ? { unconfined: true as const } : {}),
      ...(benchmark.judges.length ? { judges: benchmark.judges } : {}),
      ...(calibration ? { calibration } : {}),
      ...(calibration && request.collectLabels ? { collectingLabels: true } : {}),
      unreferenced: cases.filter((c) => !c.referenced && !c.unchecked).map((c) => c.case),
      status: "running",
      startedAt: new Date().toISOString(),
      pid: process.pid,
      trials: planTrials(benchmark, settings.k, this.deps.random),
    };
    // What a commit holds is kept by git already; the working copy's is written in as a tree, once for identical files.
    for (const side of names) if (sides[side]!.commit === undefined) await keepSetup(this.deps.git, setups[side]!);
    await this.store.save(record);
    const going: Going = { record, halt: new AbortController(), guesses: 0 };
    this.live.set(record.id, going);
    const done = (going.done = this.drive(going, benchmark, setups, shell));
    await this.publish();
    return { id: record.id, done };
  }

  /** The summaries of Measurements of one Setup, newest first: one Workflow's, or every Workflow's. */
  benchmarkResults(workflowId?: string): Promise<BenchmarkResult[]> {
    return this.results.results(workflowId);
  }

  benchmarkResult(id: string): Promise<BenchmarkResult | undefined> {
    return this.results.result(id);
  }

  /**
   * Sets two stored Measurements of the same Benchmark side by side, with the Margin and Guardrails given now, and
   * keeps the Comparison. One made again leaves the earlier ones as they are.
   */
  async compare(request: {
    baseline: string;
    candidate: string;
    margin?: number;
    guardrails?: GuardrailLimits;
  }): Promise<StoredComparison> {
    const settings = comparisonSettings(request);
    const [baseline, candidate] = [
      await this.results.result(request.baseline),
      await this.results.result(request.candidate),
    ];
    for (const [id, found] of [
      [request.baseline, baseline],
      [request.candidate, candidate],
    ] as const)
      if (!found) throw new EngineError("unknown-benchmark-result", `No stored Measurement "${id}"`);
    if (!baseline || !candidate) throw new Error("unreachable");
    const problems = [
      ...(baseline.id === candidate.id ? ["A Measurement can't be compared with itself"] : []),
      ...(baseline.benchmark === candidate.benchmark
        ? []
        : [`They measured different Benchmarks: "${baseline.benchmark}" and "${candidate.benchmark}"`]),
    ];
    if (problems.length > 0) throw new EngineError("invalid-comparison", problems.join("; "), problems);
    const stored = compareResults(baseline, candidate, settings);
    await this.results.saveComparison(stored);
    return stored;
  }

  /** The stored Comparisons, newest first. */
  benchmarkComparisons(): Promise<StoredComparison[]> {
    return this.results.comparisons();
  }

  benchmarkComparison(id: string): Promise<StoredComparison | undefined> {
    return this.results.comparison(id);
  }

  /** What one side of a Measurement measured, as it was kept when it started; undefined when nothing was kept. */
  async setup(id: string, side: Side): Promise<StoredSetup | undefined> {
    const record = await this.get(id);
    const measured = side === "setup" ? record?.measured : undefined;
    if (!measured?.workflowFile || !measured.setup) return undefined;
    const kept = measured.commit
      ? await setupAt(this.deps.git, measured.commit, measured.workflowFile).catch(() => undefined)
      : await keptSetup(this.deps.git, measured.setup, measured.workflowFile);
    if (!kept) return undefined;
    return {
      workflowFile: kept.workflowFile,
      hash: kept.hash,
      ...(measured.version ? { version: measured.version } : {}),
      files: kept.files.map(({ path, mode, content }) => ({ path, mode, content: content.toString("utf8") })),
    };
  }

  /** Ends a Measurement early: running Trials finish, and the verdict covers the completed ones. */
  async stop(id: string): Promise<MeasurementRecord> {
    const going = this.live.get(id);
    if (!going || going.record.status !== "running") {
      if (!going && !(await this.store.get(id))) throw new EngineError("unknown-measurement", `No Measurement "${id}"`);
      throw new EngineError("measurement-not-active", `Measurement "${id}" is not running`);
    }
    halt(going, "operator");
    await this.save(going.record);
    return structuredClone(going.record);
  }

  /**
   * Deletes a finished Measurement: the Comparisons that use it and its summary on the Benchmarks branch (one local
   * commit, never pushed), then its local record and the Trial detail it kept. Calibration Labels are the Benchmark's
   * own and stay. Returns the ids of the Comparisons deleted.
   */
  async remove(id: string): Promise<{ comparisons: string[] }> {
    const record = await this.get(id);
    if (!record) throw new EngineError("unknown-measurement", `No Measurement "${id}"`);
    if (this.measuring(record))
      throw new EngineError("measurement-not-finished", `Measurement "${id}" is still measuring: stop it first`);
    const comparisons = await this.results.removeResult(id, record.measured.workflowId);
    await this.forget(record);
    await this.publish();
    return { comparisons };
  }

  /**
   * Deletes every Measurement of one Workflow, as `remove` does for one, with a single commit on the Benchmarks branch.
   * Refused, deleting nothing, while any of them is measuring. Benchmark Cases and Calibration Labels stay.
   */
  async removeAll(workflowId: string): Promise<{ measurements: string[]; comparisons: string[] }> {
    const records = (await this.list()).filter((r) => r.measured.workflowId === workflowId);
    if (records.some((r) => this.measuring(r)))
      throw new EngineError(
        "measurement-not-finished",
        `A Measurement of "${workflowId}" is still measuring: stop it first`,
      );
    const measurements = records.map((r) => r.id);
    const comparisons = measurements.length > 0 ? await this.results.removeResults(measurements, workflowId) : [];
    for (const record of records) await this.forget(record);
    await this.publish();
    return { measurements, comparisons };
  }

  private measuring(record: MeasurementRecord): boolean {
    return this.live.has(record.id) || record.status === "running";
  }

  /** Removes a Measurement's local record and the Trial detail it kept. */
  private async forget(record: MeasurementRecord): Promise<void> {
    for (const trial of record.trials) {
      const runs = [trial.runId, ...(trial.interrupted ?? []).map((i) => i.runId), trial.retried?.runId];
      for (const runId of runs) if (runId) await this.deps.runs.deleteTrial(runId).catch(() => {});
      if (trial.repository) await removeTrialRepository(this.deps.workspaceDir, trial.repository).catch(() => {});
    }
    await this.store.delete(record.id);
  }

  private async drive(
    going: Going,
    benchmark: Benchmark,
    setups: Partial<Record<Side, Setup>>,
    shell: string,
  ): Promise<MeasurementRecord> {
    const { record } = going;
    const host: TrialHost = {
      catalog: this.deps.catalog,
      judges: benchmark.judges,
      ...(benchmark.simulatedOperator ? { simulatedOperator: benchmark.simulatedOperator } : {}),
      workspaceDir: this.deps.workspaceDir,
      git: this.deps.git,
      runs: this.deps.runs,
      shell,
      clock: this.deps.clock,
      timeLimitMinutes: benchmark.timeLimitMinutes,
      ...(record.unconfined ? {} : { confine: this.confining(benchmark) }),
      save: (changed) => this.save(changed),
      closed: () => this.closed,
    };
    try {
      let next = 0;
      const work = async () => {
        // The engine is closing: what is left is failed when Telemachus is next opened.
        while (next < record.trials.length) {
          await resumed(going, host.clock, () => this.save(record));
          if (this.closed || record.stopped || next >= record.trials.length) return;
          const trial = record.trials[next++]!;
          const found = benchmark.cases.find((c) => c.id === trial.case)!;
          await runTrial(host, going, trial, found, setups[trial.side]!);
        }
      };
      const workers = await Promise.allSettled(Array.from({ length: record.concurrency }, work));
      const broken = workers.find((w) => w.status === "rejected");
      if (broken) throw broken.reason;
      if (!this.closed) {
        const left = record.trials.filter((t) => t.status === "waiting");
        for (const trial of left) trial.status = "not-run";
        // Stopped with nothing left to do is just finished.
        if (!record.trials.some((t) => t.status === "not-run")) delete record.stopped;
        delete record.pause;
        record.status = "finished";
        conclude(record, benchmark);
      }
    } catch (e) {
      record.status = "failed";
      record.error = messageOf(e);
    }
    if (record.status !== "running") {
      record.finishedAt = new Date().toISOString();
      record.validityNotes = validityNotes(record);
    }
    await this.save(record);
    // What a Comparison needs of a finished Measurement, kept where it may be committed.
    if (record.status === "finished" && !record.collectingLabels) await this.results.saveResult(summarize(record));
    this.live.delete(record.id);
    await this.publish();
    return record;
  }

  private save(record: MeasurementRecord): Promise<void> {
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

  async get(id: string): Promise<MeasurementRecord | undefined> {
    const live = this.live.get(id);
    return live ? structuredClone(live.record) : this.store.get(id);
  }

  async list(): Promise<MeasurementRecord[]> {
    const stored = await this.store.list();
    return stored.map((r) => {
      const live = this.live.get(r.id);
      return live ? structuredClone(live.record) : r;
    });
  }

  /** Resolves once no Measurement is going and every record is saved. */
  async idle(): Promise<void> {
    while (this.live.size > 0) await Promise.allSettled([...this.live.values()].map((l) => l.done));
  }

  /** Starts no more Trials. */
  close(): void {
    this.closed = true;
    for (const { halt } of this.live.values()) halt.abort();
  }

  /** Fails every Measurement left going by a Telemachus that has since stopped. */
  recover(): Promise<void> {
    return recoverMeasurements(this.deps.workspaceDir, this.store);
  }
}
