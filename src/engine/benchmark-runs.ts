/** Benchmark Runs: planning the Trials, running each in its Trial repository, grading it and keeping the record. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { incompatibilities } from "./benchmark-compatibility.js";
import { BenchmarkRunStore } from "./benchmark-run-store.js";
import { readBenchmark, type Benchmark, type BenchmarkCase } from "./benchmarks.js";
import { checkGraders, type GraderCheck } from "./grader-check.js";
import { grade, readHiddenFiles } from "./grader.js";
import type { ResolvedModel } from "./model-profile.js";
import type { ModelSpec } from "./providers.js";
import { runState } from "./run-state.js";
import type { Measurements } from "./measurements.js";
import { drivenElsewhere, EngineError, type RunRecord, type Runs } from "./runs.js";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import { createTrialRepository, removeTrialRepository, trialDiff, type TrialRepository } from "./trial-repository.js";
import { validityNotes } from "./validity-notes.js";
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

/** How a side is named in what refuses it. */
const sideName = (side: Side, { workflowId }: BenchmarkSide) =>
  `${side === "baseline" ? "Baseline" : "Candidate"} "${workflowId}"`;

/** One side of a comparison: a Workflow Version. */
export interface BenchmarkSide {
  workflowId: string;
  /** The commit of the Workflow Version, as `workflowVersions` lists it. */
  version: string;
}

/** A Benchmark's Grader check, with how the sides asked about don't match it. */
export interface BenchmarkCheck extends GraderCheck {
  /** Why a Benchmark Run of these sides would be refused, one mismatch each; empty without sides. */
  mismatches: string[];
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
  /**
   * In USD: once the Trials have spent more, no more start. It counts money, and a subscription's API-equivalent
   * estimate. Refused when what a Step spends can't be counted.
   */
  budget?: number;
  /** Keeps each Trial repository after its Trial is graded, to look at. */
  keepTrialRepositories?: boolean;
}

/**
 * `failed` (the Run failed) and `exhausted` (a Step ran out of attempts) are the Workflow's doing and grade 0. The others
 * leave the Trial ungraded: `infrastructure` (the Provider or the machine failed, twice) and `cancelled` (the Operator
 * ended its Run). A subscription limit is neither: the Trial is run again.
 */
export type TrialErrorKind = "failed" | "exhausted" | "infrastructure" | "cancelled";

export interface TrialRecord {
  case: string;
  side: Side;
  /** Which of its side's K Trials on the Case it is, from 1. */
  number: number;
  /**
   * `ungraded`: nothing could be said about it; `errorKind` and `error` say why. `not-run`: the Benchmark Run stopped
   * before it was done.
   */
  status: "waiting" | "running" | "graded" | "ungraded" | "not-run";
  /** Its Run, once it has one. */
  runId?: string;
  /** From 0 to 1. */
  grade?: number;
  /** Why it has no grade, or why its grade is 0 without the Grader having run. */
  errorKind?: TrialErrorKind;
  error?: string;
  /** The attempts a subscription limit cut short, each run again: an infrastructure retry that is never a failure. */
  interrupted?: { runId?: string; error: string; measurements?: Measurements }[];
  /** The attempt an infrastructure failure ended, which this one replaces. */
  retried?: { runId?: string; error: string; measurements?: Measurements };
  /** What it changed against the Case commit. */
  diff?: string;
  /** Why there is no diff: the Trial left a repository git can't read. It has no bearing on the grade. */
  diffError?: string;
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
  /**
   * Set while a subscription limit holds every Trial back. `resetsAt` is the Provider's reset time, when it gives one;
   * the Benchmark Run goes on at `resumesAt`.
   */
  pause?: { reason: string; resetsAt?: string; resumesAt: string };
  /** In USD, as `BenchmarkRunRequest.budget`. */
  budget?: number;
  /** What the attempts that have ended spent against the budget, in USD. Only kept when there is one. */
  spentUsd?: number;
  /** Why Trials were left `not-run`: the budget was exceeded, or the Operator pressed Stop. */
  stopped?: "budget" | "operator";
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
  /** What to have in mind when reading the verdict, once it is over. */
  validityNotes?: string[];
}

export interface BenchmarkRunHandle {
  id: string;
  done: Promise<BenchmarkRunRecord>;
}

function settingsOf(request: BenchmarkRunRequest) {
  const { k = DEFAULT_K, margin = DEFAULT_MARGIN, concurrency = DEFAULT_CONCURRENCY } = request;
  const { budget } = request;
  const problems = [
    ...(budget === undefined || (Number.isFinite(budget) && budget > 0) ? [] : ["The budget must be above 0 USD"]),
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
  return {
    k,
    margin,
    concurrency,
    ...(budget === undefined ? {} : { budget }),
    ...(guardrails && Object.keys(guardrails).length > 0 ? { guardrails } : {}),
  };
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

/** How long to wait at a limit with no reset time: twice as long each time nothing was graded in between. */
const FIRST_WAIT_MS = 15 * 60_000;
const LONGEST_WAIT_MS = 60 * 60_000;

/** The time a Benchmark Run waits by. */
export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Resolves once `ms` have passed, or as soon as `signal` is aborted. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/** The longest delay a timer takes; a longer sleep is slept in parts. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(ms, LONGEST_TIMER_MS));
      signal.addEventListener("abort", done, { once: true });
    }),
};

/** A Benchmark Run this process drives. */
interface Going {
  record: BenchmarkRunRecord;
  done?: Promise<BenchmarkRunRecord>;
  /** Aborted when nothing is to be waited for any more: stopped, or the engine is closing. */
  halt: AbortController;
  /** The wait for the end of the pause, shared by everything held back by it. */
  waiting?: Promise<void>;
  /** The pauses with no reset time since a Trial was last graded. */
  guesses: number;
}

/** What a Trial's ended attempts spent: money, and a subscription's API-equivalent estimate. */
const spentUsd = ({ measurements, retried, interrupted = [] }: TrialRecord) =>
  [measurements, retried?.measurements, ...interrupted.map((i) => i.measurements)].reduce(
    (sum, m) => sum + (m ? m.total.costUsd + m.total.estimatedCostUsd : 0),
    0,
  );

const STOPPED = "Telemachus stopped while this Benchmark Run was going";

const messageOf = (e: unknown) =>
  e instanceof EngineError && e.problems.length > 0
    ? [e.message, ...e.problems.filter((p) => !e.message.includes(p))].join("; ")
    : e instanceof Error
      ? e.message
      : String(e);

export class BenchmarkRuns {
  private readonly store: BenchmarkRunStore;
  private live = new Map<string, Going>();
  private closed = false;
  /** The last save asked for, so that Trials finishing together are saved one after another, in order. */
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private deps: {
      workspaceDir: string;
      git: WorkspaceGit;
      runs: Runs;
      findShell(): string | undefined;
      /** The model each Step of a Workflow Version runs on, by Step id. */
      modelsAt(version: string, workflowFile: string): Promise<Record<string, ModelSpec | undefined>>;
      /** Whether what a model spends is known in USD. */
      countsInUsd(model: ModelSpec): boolean;
      /** What of a Workflow is not committed, by its file: empty when all a Workflow Version covers is. */
      uncommitted(file: string): Promise<string[]>;
      /** The Workflow file of the working copy, which names the Workflow's versions. */
      workflow(id: string): Promise<WorkflowEntry | undefined>;
      clock: Clock;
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

  /**
   * Checks a committed Benchmark's Graders, and that the sides given could be compared on it: what a start checks
   * before it spends anything.
   */
  async check(id: string, sides: Partial<Record<Side, BenchmarkSide>> = {}): Promise<BenchmarkCheck> {
    const shell = this.shell();
    const benchmark = await readBenchmark(this.deps.git, id);
    const mismatches: string[] = [];
    for (const side of SIDES) {
      const chosen = sides[side];
      if (!chosen) continue;
      try {
        const file = await this.workflowFile(chosen);
        mismatches.push(
          ...(await this.uncommittedProblems(side, chosen, file)),
          ...(await this.compatibilityProblems(benchmark, side, chosen, file)),
        );
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
        mismatches.push(`${sideName(side, chosen)}: ${e.message}`);
      }
    }
    return { ...(await checkGraders(this.deps.workspaceDir, this.deps.git, shell, benchmark)), mismatches };
  }

  async start(request: BenchmarkRunRequest): Promise<BenchmarkRunHandle> {
    const settings = settingsOf(request);
    const shell = this.shell();
    const benchmark = await readBenchmark(this.deps.git, request.benchmark);
    const files = {
      baseline: await this.workflowFile(request.baseline),
      candidate: await this.workflowFile(request.candidate),
    };
    await this.checkSides(benchmark, request, files);
    if (settings.budget !== undefined) await this.checkBudget(request, files);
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
    const going: Going = { record, halt: new AbortController(), guesses: 0 };
    this.live.set(record.id, going);
    const done = (going.done = this.drive(going, benchmark, files, shell));
    await this.publish();
    return { id: record.id, done };
  }

  /** A side with uncommitted changes: the Workflow Version compared would not be the Workflow as it is. */
  private async uncommittedProblems(side: Side, chosen: BenchmarkSide, file: string): Promise<string[]> {
    const parts = await this.deps.uncommitted(file);
    return parts.length === 0 ? [] : [`${sideName(side, chosen)}: it has uncommitted changes in ${parts.join(", ")}`];
  }

  /** Every way in which a side's Workflow doesn't match the Benchmark. */
  private async compatibilityProblems(
    benchmark: Benchmark,
    side: Side,
    chosen: BenchmarkSide,
    file: string,
  ): Promise<string[]> {
    const found = await incompatibilities(this.deps.git, benchmark, chosen, file);
    return found.map((problem) => `${sideName(side, chosen)}: ${problem}`);
  }

  /** Refuses the start with every problem of both sides: uncommitted changes first, then mismatches. */
  private async checkSides(benchmark: Benchmark, request: BenchmarkRunRequest, files: Record<Side, string>) {
    const of = async (problemsOf: (side: Side) => Promise<string[]>) => {
      const problems: string[] = [];
      for (const side of SIDES) problems.push(...(await problemsOf(side)));
      return problems;
    };
    const uncommitted = await of((side) => this.uncommittedProblems(side, request[side], files[side]));
    if (uncommitted.length > 0)
      throw new EngineError(
        "uncommitted-workflow",
        `Nothing was run. Commit these changes, then start again. ${uncommitted.join("; ")}`,
        uncommitted,
      );
    const mismatched = await of((side) => this.compatibilityProblems(benchmark, side, request[side], files[side]));
    if (mismatched.length > 0)
      throw new EngineError(
        "incompatible-benchmark-run",
        `Nothing was run. The Workflows and the Benchmark don't match: ${mismatched.join("; ")}`,
        mismatched,
      );
  }

  /** Refuses a budget that would be passed without anyone knowing: a Step whose cost Telemachus can't count. */
  private async checkBudget(request: BenchmarkRunRequest, files: Record<Side, string>): Promise<void> {
    const problems: string[] = [];
    for (const side of SIDES) {
      const models = await this.deps.modelsAt(request[side].version, files[side]);
      for (const [step, model] of Object.entries(models))
        if (!model || !this.deps.countsInUsd(model))
          problems.push(
            `${side} Step "${step}": the cost of ${model ? `${model.model} on ${model.provider}` : "its model"} is not known in USD`,
          );
    }
    if (problems.length > 0)
      throw new EngineError(
        "unenforceable-budget",
        `Nothing was run. The budget could not be enforced: ${problems.join("; ")}. Start without a budget.`,
        problems,
      );
  }

  /** Counts what has been spent, and stops the Benchmark Run once that is more than its budget. */
  private charge(going: Going): void {
    const { record } = going;
    if (record.budget === undefined) return;
    // Rounded, so that an amount exactly at the budget is not taken to be over it.
    record.spentUsd = Math.round(record.trials.reduce((sum, t) => sum + spentUsd(t), 0) * 1e8) / 1e8;
    if (record.spentUsd > record.budget) this.halt(going, "budget");
  }

  /** Starts no more Trials, and waits for no limit. */
  private halt(going: Going, why: "budget" | "operator"): void {
    going.record.stopped ??= why;
    delete going.record.pause;
    going.halt.abort();
  }

  /** Ends a Benchmark Run early: running Trials finish, and the verdict covers the completed ones. */
  async stop(id: string): Promise<BenchmarkRunRecord> {
    const going = this.live.get(id);
    if (!going || going.record.status !== "running") {
      if (!going && !(await this.store.get(id)))
        throw new EngineError("unknown-benchmark-run", `No Benchmark Run "${id}"`);
      throw new EngineError("benchmark-run-not-active", `Benchmark Run "${id}" is not running`);
    }
    this.halt(going, "operator");
    await this.save(going.record);
    return structuredClone(going.record);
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

  /** Holds every Trial back until a limit's reset time, or for a while when the Provider gives none. */
  private pause(going: Going, reason: string, resetsAt?: string): void {
    const now = this.deps.clock.now();
    const reset = resetsAt ? Date.parse(resetsAt) : NaN;
    // A reset time that has passed says nothing: waiting for it would try again at once, over and over.
    const known = reset > now;
    const current = going.record.pause;
    if (current && !known) return;
    const resumes = known ? reset : now + Math.min(FIRST_WAIT_MS * 2 ** going.guesses++, LONGEST_WAIT_MS);
    if (current && resumes <= Date.parse(current.resumesAt)) return;
    going.record.pause = { reason, ...(known ? { resetsAt } : {}), resumesAt: new Date(resumes).toISOString() };
  }

  /** Resolves once nothing holds the Benchmark Run back: at once when it is not paused. */
  private async resumed(going: Going): Promise<void> {
    // Asked again after each wait: a new pause may have begun while the end of the last one was being saved.
    while (going.record.pause && !going.halt.signal.aborted)
      // Cleared only once it has settled, which is after it is assigned: a wait that is over at once would otherwise
      // be kept for good, and no later pause would be waited for.
      await (going.waiting ??= this.waitOut(going).finally(() => (going.waiting = undefined)));
  }

  private async waitOut({ record, halt }: Going): Promise<void> {
    const left = () => Date.parse(record.pause!.resumesAt) - this.deps.clock.now();
    while (!halt.signal.aborted && left() > 0) await this.deps.clock.sleep(left(), halt.signal);
    if (halt.signal.aborted) return;
    delete record.pause;
    await this.save(record);
  }

  private async drive(
    going: Going,
    benchmark: Benchmark,
    files: Record<Side, string>,
    shell: string,
  ): Promise<BenchmarkRunRecord> {
    const { record } = going;
    try {
      let next = 0;
      const work = async () => {
        // The engine is closing: what is left is failed when Telemachus is next opened.
        while (next < record.trials.length) {
          await this.resumed(going);
          if (this.closed || record.stopped || next >= record.trials.length) return;
          const trial = record.trials[next++]!;
          const found = benchmark.cases.find((c) => c.id === trial.case)!;
          await this.runTrial(going, trial, found, files[trial.side], shell);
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
    this.live.delete(record.id);
    await this.publish();
    return record;
  }

  /**
   * Runs a Trial and grades it: again after each subscription limit that cuts it short, and once more if the
   * infrastructure failed it.
   */
  private async runTrial(
    going: Going,
    trial: TrialRecord,
    benchmarkCase: BenchmarkCase,
    workflowFile: string,
    shell: string,
  ): Promise<void> {
    const { record } = going;
    /** Takes the Trial back to where it was before its last attempt, keeping what that attempt is remembered by. */
    const again = (keep: Pick<TrialRecord, "interrupted" | "retried">) => {
      const { case: id, side, number } = trial;
      for (const key of Object.keys(trial)) delete trial[key as keyof TrialRecord];
      Object.assign(trial, { case: id, side, number, status: "waiting", ...keep });
    };
    /** Whether a subscription limit cut the last attempt short. */
    let cut = false;
    for (;;) {
      const held = !!record.pause;
      await this.resumed(going);
      if (this.closed) return;
      // A stop lets a running Trial finish, its infrastructure retry too, but waits for no limit.
      if (record.stopped && (cut || held)) {
        trial.status = "not-run";
        return this.save(record);
      }
      trial.status = "running";
      const limit = await this.attempt(record, trial, benchmarkCase, workflowFile, shell);
      const { runId, error, measurements, retried, interrupted = [] } = trial;
      cut = !!limit;
      if (limit) {
        const short = { runId, error: limit.reason, measurements };
        again({ interrupted: [...interrupted, short], ...(retried ? { retried } : {}) });
        this.charge(going);
        if (!record.stopped) this.pause(going, limit.reason, limit.resetsAt);
      } else if (trial.errorKind === "infrastructure" && !retried && !this.closed) {
        const failed = { runId, error: error!, measurements };
        again({ retried: failed, ...(interrupted.length ? { interrupted } : {}) });
        this.charge(going);
      } else {
        if (trial.grade !== undefined) going.guesses = 0;
        this.charge(going);
        await this.save(record);
        return;
      }
      await this.save(record);
    }
  }

  /** One Run of a Trial, in a Trial repository made for it. */
  private async attempt(
    record: BenchmarkRunRecord,
    trial: TrialRecord,
    benchmarkCase: BenchmarkCase,
    workflowFile: string,
    shell: string,
  ): Promise<{ reason: string; resetsAt?: string } | undefined> {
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
    let limit: { reason: string; resetsAt?: string } | undefined;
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
      // A Trial can damage its own repository: that loses the diff, and says nothing about how its Run ended.
      try {
        trial.diff = await trialDiff(workspaceDir, repository);
      } catch (e) {
        trial.diffError = messageOf(e);
      }
      if (pause?.kind === "exhausted") failed("exhausted", pause.reason);
      // Nothing can be said of it yet: it is run again once the limit resets.
      else if (pause?.kind === "limit") limit = { reason: pause.reason, resetsAt: pause.resetsAt };
      else if (run.status === "failed" && run.trial?.infrastructureFailure) ungraded("infrastructure", run.error!);
      else if (run.status === "failed") failed("failed", run.error!);
      else if (run.status !== "succeeded") ungraded("cancelled", "The Run was cancelled");
      else {
        const result = await grade(benchmarkCase.grader, {
          directory: join(workspaceDir, repository.path),
          hidden: await readHiddenFiles(git, benchmarkCase),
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
    // An attempt a limit cut short is run again, so there is nothing in it to look at.
    if (repository && (!record.keepTrialRepositories || limit)) {
      await removeTrialRepository(workspaceDir, repository.path);
      delete trial.repository;
    }
    return limit;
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
      delete record.pause;
      record.status = "failed";
      record.error = STOPPED;
      record.finishedAt = new Date().toISOString();
      record.validityNotes = validityNotes(record);
      await this.store.save(record);
    }
  }
}
