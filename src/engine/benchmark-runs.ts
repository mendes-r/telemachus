/**
 * Benchmark Runs: starting one once nothing refuses it, running its Trials under the concurrency limit, stopping it and
 * keeping its record. What refuses one, its order, its budget, its pauses and its Trials are each a module of their own.
 */
import { randomUUID } from "node:crypto";
import { checkBudget } from "./benchmark-budget.js";
import { conclude } from "./benchmark-conclusion.js";
import { checkJudges, judgeMismatches } from "./benchmark-judge-rules.js";
import { halt, resumed, type Clock, type Going } from "./benchmark-pauses.js";
import { planTrials } from "./benchmark-planning.js";
import { recoverBenchmarkRuns } from "./benchmark-recovery.js";
import {
  type BenchmarkCheck,
  type BenchmarkRunHandle,
  type BenchmarkRunRecord,
  type BenchmarkRunRequest,
  type BenchmarkSide,
  type MeasureRequest,
  type MeasuredSide,
  type Side,
  ALL_SIDES,
  sideKey,
} from "./benchmark-run-record.js";
import {
  BenchmarkResultStore,
  compareResults,
  comparisonSettings,
  legacyComparison,
  summarize,
  type BenchmarkResult,
  type StoredComparison,
} from "./benchmark-results.js";
import type { GuardrailLimits } from "./verdict.js";
import { BenchmarkRunStore } from "./benchmark-run-store.js";
import { caseHashes } from "./benchmark-hashes.js";
import { messageOf, runTrial, type TrialHost } from "./benchmark-trials.js";
import { trialFolder } from "./trial-repository.js";
import { checkSides, settingsOf, sideMismatches, sideSetup, type SideEvidence } from "./benchmark-validation.js";
import { readBenchmark, type Benchmark } from "./benchmarks.js";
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
export type * from "./benchmark-run-record.js";

export class BenchmarkRuns {
  private readonly store: BenchmarkRunStore;
  private readonly results: BenchmarkResultStore;
  private live = new Map<string, Going>();
  private closed = false;
  /** The last save asked for, so that Trials finishing together are saved one after another, in order. */
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private deps: SideEvidence & {
      workspaceDir: string;
      runs: Runs;
      findShell(): string | undefined;
      /** What confines the Trials. */
      sandbox: Sandbox;
      /** What runs a judge, says whether it can, and counts what it and the Steps spend. */
      catalog: ProviderCatalog;
      clock: Clock;
      /** From 0 to 1, for the order of the Trials. */
      random(): number;
      /** Called with the history whenever a Benchmark Run changes. */
      changed(list: BenchmarkRunRecord[]): void;
    },
  ) {
    this.store = new BenchmarkRunStore(deps.workspaceDir);
    this.results = new BenchmarkResultStore(deps.workspaceDir);
  }

  /** Confines a Trial repository of a Benchmark, for a Trial or its Grader. */
  private confining({ allowedHosts, allowedEnv }: Benchmark) {
    return (repository: string, alias?: string) =>
      this.deps.sandbox.confine({
        workspaceDir: this.deps.workspaceDir,
        repository,
        folder: trialFolder(repository),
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
   * Checks a committed Benchmark's Graders, and that the sides given could be compared on it: what a start checks
   * before it spends anything.
   */
  async check(
    id: string,
    sides: Partial<Record<Side, BenchmarkSide>> = {},
    { unconfined = false }: { unconfined?: boolean } = {},
  ): Promise<BenchmarkCheck> {
    const shell = this.shell();
    const benchmark = await readBenchmark(this.deps.workspaceDir, this.deps.git, id);
    const mismatches = await sideMismatches(this.deps, benchmark, sides);
    // The rule is about all the sides asked about, and is asked once each of them is one the Benchmark can be run on.
    const { baseline, candidate, setup } = sides;
    if (((baseline && candidate) || setup) && mismatches.length === 0) {
      const setups: Partial<Record<Side, Setup>> = {};
      for (const side of ALL_SIDES) if (sides[side]) setups[side] = await sideSetup(this.deps, sides[side]);
      mismatches.push(...(await judgeMismatches(this.deps, benchmark.judges, setups)));
      mismatches.push(...(await operatorProblems(this.deps.catalog, benchmark, Object.values(setups))));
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
      uncommitted,
      ...(calibration ? { calibration } : {}),
      ...(unconfinable === undefined ? {} : { unconfinable }),
    };
  }

  /** Starts a Benchmark Run of one Setup: it compares nothing, and keeps a summary to be compared with later. */
  measure(request: MeasureRequest): Promise<BenchmarkRunHandle> {
    const { workflowId, commit } = request;
    return this.begin(
      request,
      { setup: { workflowId, ...(commit === undefined ? {} : { commit }) } },
      settingsOf(request),
    );
  }

  private async begin(
    request: Pick<BenchmarkRunRequest, "benchmark" | "keepTrialRepositories" | "unconfined" | "collectLabels">,
    sides: Partial<Record<Side, BenchmarkSide>>,
    settings: ReturnType<typeof settingsOf>,
  ): Promise<BenchmarkRunHandle> {
    const shell = this.shell();
    const unconfined = request.unconfined === true;
    const unconfinable = unconfined ? undefined : await this.deps.sandbox.unavailable();
    if (unconfinable !== undefined)
      throw new EngineError(
        "confinement-unavailable",
        `Nothing was run. Trials can't be confined on this machine. ${unconfinable} Or choose to run unconfined.`,
        [unconfinable],
      );
    const benchmark = await readBenchmark(this.deps.workspaceDir, this.deps.git, request.benchmark);
    // What each side is, as the working copy has it now: nothing edited after this reaches a Trial.
    const names = Object.keys(sides) as Side[];
    const setups: Partial<Record<Side, Setup>> = {};
    for (const side of names) setups[side] = await sideSetup(this.deps, sides[side]!);
    checkSides(benchmark, sides, setups);
    checkOperator(await operatorProblems(this.deps.catalog, benchmark, Object.values(setups)));
    await checkJudges(this.deps, benchmark.judges, setups);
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
    const fromStartingFiles = benchmark.cases.filter((c) => "files" in c.start).map((c) => c.id);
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
    const kept: Pick<BenchmarkRunRecord, "baseline" | "candidate" | "measured"> = {};
    for (const side of names) kept[sideKey(side)] = await measured(side);
    const record: BenchmarkRunRecord = {
      id,
      benchmark: benchmark.id,
      benchmarkCommit: benchmark.commit,
      ...kept,
      caseHashes: caseHashes(benchmark),
      ...settings,
      verdictBy: "wins",
      keepTrialRepositories: request.keepTrialRepositories === true,
      ...(unconfined ? { unconfined: true as const } : {}),
      ...(fromStartingFiles.length ? { fromStartingFiles } : {}),
      ...(benchmark.judges.length ? { judges: benchmark.judges } : {}),
      ...(calibration ? { calibration } : {}),
      ...(calibration && request.collectLabels ? { collectingLabels: true } : {}),
      unreferenced: cases.filter((c) => !c.referenced && !c.unchecked).map((c) => c.case),
      status: "running",
      startedAt: new Date().toISOString(),
      pid: process.pid,
      trials: planTrials(benchmark, settings.k, this.deps.random, names),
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

  /** The summaries of Benchmark Runs of one Setup, newest first: one Workflow's, or every Workflow's. */
  benchmarkResults(workflowId?: string): Promise<BenchmarkResult[]> {
    return this.results.results(workflowId);
  }

  benchmarkResult(id: string): Promise<BenchmarkResult | undefined> {
    return this.results.result(id);
  }

  /**
   * Sets two stored Benchmark Runs of the same Benchmark side by side, with the Margin and Guardrails given now, and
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
      if (!found) throw new EngineError("unknown-benchmark-result", `No stored Benchmark Run "${id}"`);
    if (!baseline || !candidate) throw new Error("unreachable");
    const problems = [
      ...(baseline.id === candidate.id ? ["A Benchmark Run can't be compared with itself"] : []),
      ...(baseline.benchmark === candidate.benchmark
        ? []
        : [`They measured different Benchmarks: "${baseline.benchmark}" and "${candidate.benchmark}"`]),
    ];
    if (problems.length > 0) throw new EngineError("invalid-comparison", problems.join("; "), problems);
    const stored = compareResults(baseline, candidate, settings);
    await this.results.saveComparison(stored);
    return stored;
  }

  /** The stored Comparisons and the legacy two-sided Benchmark Runs, newest first. */
  async benchmarkComparisons(): Promise<StoredComparison[]> {
    const legacy = (await this.list()).flatMap((r) => legacyComparison(r) ?? []);
    return [...(await this.results.comparisons()), ...legacy].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async benchmarkComparison(id: string): Promise<StoredComparison | undefined> {
    const stored = await this.results.comparison(id);
    if (stored) return stored;
    const run = await this.get(id);
    return run && legacyComparison(run);
  }

  /** What one side of a Benchmark Run measured, as it was kept when it started; undefined when nothing was kept. */
  async setup(id: string, side: Side): Promise<StoredSetup | undefined> {
    const record = await this.get(id);
    const measured = record?.[sideKey(side)];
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

  /** Ends a Benchmark Run early: running Trials finish, and the verdict covers the completed ones. */
  async stop(id: string): Promise<BenchmarkRunRecord> {
    const going = this.live.get(id);
    if (!going || going.record.status !== "running") {
      if (!going && !(await this.store.get(id)))
        throw new EngineError("unknown-benchmark-run", `No Benchmark Run "${id}"`);
      throw new EngineError("benchmark-run-not-active", `Benchmark Run "${id}" is not running`);
    }
    halt(going, "operator");
    await this.save(going.record);
    return structuredClone(going.record);
  }

  private async drive(
    going: Going,
    benchmark: Benchmark,
    setups: Partial<Record<Side, Setup>>,
    shell: string,
  ): Promise<BenchmarkRunRecord> {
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
    // What a Comparison needs of a finished Benchmark Run, kept where it may be committed.
    if (record.status === "finished" && record.measured && !record.collectingLabels)
      await this.results.saveResult(summarize(record));
    this.live.delete(record.id);
    await this.publish();
    return record;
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
    for (const { halt } of this.live.values()) halt.abort();
  }

  /** Fails every Benchmark Run left going by a Telemachus that has since stopped. */
  recover(): Promise<void> {
    return recoverBenchmarkRuns(this.deps.workspaceDir, this.store);
  }
}
