/**
 * One Trial of a Measurement: its Runs, each in a Trial repository of its own, and the grade of the one that counts.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { overBudget } from "./benchmark-budget.js";
import { halt, pause, resumed, type Clock, type Going } from "./benchmark-pauses.js";
import type { MeasurementRecord, TrialErrorKind, TrialRecord } from "./measurement-record.js";
import type { BenchmarkCase } from "./benchmarks.js";
import type { Confinement } from "./confinement.js";
import { readHiddenFiles } from "./grader.js";
import { gradeResult } from "./grading.js";
import { COST_UNITS } from "./measurements.js";
import type { ResolvedModel } from "./model-profile.js";
import { runState } from "./run-state.js";
import { EngineError, type RunRecord, type Runs } from "./runs.js";
import {
  createTrialRepository,
  moveOutOfReach,
  removePathClones,
  removeTrialRepository,
  trialChanges,
  trialDiff,
  type TrialRepository,
} from "./trial-repository.js";
import type { Setup } from "./setup.js";
import { askSimulatedOperator, briefOf } from "./simulated-operator.js";
import type { WorkspaceGit } from "./workspace-git.js";
import type { SubscriptionLimit } from "./host.js";
import type { ProviderCatalog } from "./provider-catalog.js";

/** What running a Trial needs of the Measurement that runs it. */
export interface TrialHost {
  catalog: Pick<ProviderCatalog, "adapterFor" | "costOf" | "countsInUsd">;
  save(record: MeasurementRecord): Promise<void>;
  closed(): boolean;
  /** The judges of the Benchmark's Judge Grader Cases. */
  judges: ResolvedModel[];
  /** The Benchmark's Simulated Operator, which answers its Trials' Operator Questions. */
  simulatedOperator?: ResolvedModel;
  workspaceDir: string;
  git: WorkspaceGit;
  runs: Runs;
  /** A POSIX shell, for the Grader. */
  shell: string;
  clock: Clock;
  /** How long a Trial's Run may take. */
  timeLimitMinutes: number;
  /**
   * Confines a Trial to its Trial repository, at an absolute path, with the path it was moved from, if it was. Absent
   * in an unconfined Measurement.
   */
  confine?(repository: string, alias?: string): Promise<Confinement>;
}

export const messageOf = (e: unknown) =>
  e instanceof EngineError && e.problems.length > 0
    ? [e.message, ...e.problems.filter((p) => !e.message.includes(p))].join("; ")
    : e instanceof Error
      ? e.message
      : String(e);

/**
 * Runs a Trial and grades it: again after each subscription limit that cuts it short, and once more if the
 * infrastructure failed it.
 */
export async function runTrial(
  host: TrialHost,
  going: Going,
  trial: TrialRecord,
  benchmarkCase: BenchmarkCase,
  setup: Setup,
): Promise<void> {
  const { record } = going;
  /** Counts what has been spent, and stops the Measurement once that is more than its budget. */
  const charge = () => {
    if (overBudget(record)) halt(going, "budget");
  };
  const save = () => host.save(record);
  /** Takes the Trial back to where it was before its last Run, keeping what that Run is remembered by. */
  const again = (keep: Pick<TrialRecord, "interrupted" | "retried">) => {
    const { case: id, number } = trial;
    for (const key of Object.keys(trial)) delete trial[key as keyof TrialRecord];
    Object.assign(trial, { case: id, number, status: "waiting", ...keep });
  };
  /** Whether a subscription limit cut the last Run short. */
  let cut = false;
  for (;;) {
    const held = !!record.pause;
    await resumed(going, host.clock, save);
    if (host.closed()) return;
    // A stop lets a running Trial finish, its infrastructure retry too, but waits for no limit.
    if (record.stopped && (cut || held)) {
      trial.status = "not-run";
      return save();
    }
    trial.status = "running";
    const limit = await runOnce(host, going, trial, benchmarkCase, setup);
    const { runId, error, measurements, retried, interrupted = [] } = trial;
    cut = !!limit;
    if (limit) {
      const short = { runId, error: limit.reason, measurements };
      again({ interrupted: [...interrupted, short], ...(retried ? { retried } : {}) });
      charge();
      if (!record.stopped) pause(going, host.clock, limit);
    } else if (trial.errorKind === "infrastructure" && !retried && !host.closed()) {
      const failed = { runId, error: error!, measurements };
      again({ retried: failed, ...(interrupted.length ? { interrupted } : {}) });
      charge();
    } else {
      if (trial.grade !== undefined) going.guesses = 0;
      if (trial.grade !== undefined && !record.keepTrialRepositories) await forget(host, trial);
      charge();
      await save();
      return;
    }
    await save();
  }
}

/**
 * Deletes the Run records of a graded Trial, and of the Runs that came before it: the Measurement's summary keeps
 * what is worth keeping of them.
 */
async function forget(host: TrialHost, trial: TrialRecord) {
  const ids = [trial.runId, ...(trial.interrupted ?? []).map((i) => i.runId), trial.retried?.runId];
  for (const id of ids) if (id) await host.runs.deleteTrial(id).catch(() => {});
  delete trial.runId;
}

/** Calls `end` once a Trial's Run has taken its time limit, unless `ended` is aborted first. */
async function overTimeLimit(
  { clock, timeLimitMinutes }: TrialHost,
  ended: AbortSignal,
  end: () => Promise<void>,
): Promise<void> {
  const until = clock.now() + timeLimitMinutes * 60_000;
  while (!ended.aborted && clock.now() < until) await clock.sleep(until - clock.now(), ended);
  if (!ended.aborted) await end();
}

/** One Run of a Trial, in a Trial repository made for it. */
async function runOnce(
  host: TrialHost,
  going: Going,
  trial: TrialRecord,
  benchmarkCase: BenchmarkCase,
  setup: Setup,
): Promise<SubscriptionLimit | undefined> {
  const { workspaceDir, git, runs, shell } = host;
  const { record } = going;
  const { workflowId, version } = record.measured;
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
  let limit: SubscriptionLimit | undefined;
  let confinement: Confinement | undefined;
  try {
    repository = await createTrialRepository(workspaceDir, git, {
      id: runId,
      start: benchmarkCase.start,
      overlay: { files: setup.files, workflowFile: setup.workflowFile },
    });
    trial.repository = repository.path;
    confinement = await host.confine?.(join(workspaceDir, repository.path));
    const handle = await runs.startTrial({
      ...(host.simulatedOperator
        ? {
            operator: async (question, signal) => {
              const { text, cost } = await askSimulatedOperator(
                host.catalog,
                host.simulatedOperator!,
                briefOf(benchmarkCase.inputs, benchmarkCase.referenceRun?.questions),
                question,
                signal,
              );
              const spent = (trial.operatorCost ??= { costUsd: 0, estimatedCostUsd: 0, credits: 0 });
              for (const unit of COST_UNITS) spent[unit] += cost[unit];
              return text;
            },
          }
        : {}),
      id: runId,
      workflowId,
      version,
      inputs: benchmarkCase.inputs,
      measurementId: record.id,
      repository: repository.path,
      baseCommit: benchmarkCase.start.commit,
      ...(confinement ? { confinement, confine: host.confine } : {}),
    });
    trial.runId = runId;
    record.models ??= (await runs.get(runId))!.models;
    let timedOut = false;
    const ended = new AbortController();
    const timing = overTimeLimit(host, ended.signal, async () => {
      timedOut = true;
      // It may have ended on its own in this same instant.
      await runs.cancel(runId).catch(() => {});
    });
    await host.save(record);
    let run: RunRecord = await handle.done;
    ended.abort();
    await timing;
    const { pauses } = runState(run.events);
    // Of several, a limit: what it stopped is unmeasured, so the Trial is run again whatever else happened in it.
    const pausedIn = run.status === "paused" ? (pauses.find((p) => p.kind === "limit") ?? pauses[0]) : undefined;
    // Nothing will ever resume a Trial.
    if (run.status === "paused") run = await runs.cancel(runId);
    trial.measurements = run.measurements;
    /** Where the Trial's commands knew the repository to be. */
    let alias: string | undefined;
    if (confinement) {
      await confinement.close();
      confinement = undefined;
      alias = join(workspaceDir, repository.path);
      repository = await moveOutOfReach(workspaceDir, repository);
      trial.repository = repository.path;
    }
    // A Trial can damage its own repository: that loses the diff, and says nothing about how its Run ended.
    try {
      trial.diff = await trialDiff(workspaceDir, repository);
    } catch (e) {
      trial.diffError = messageOf(e);
    }
    if (pausedIn?.kind === "exhausted") failed("exhausted", pausedIn.reason);
    // Nothing can be said of it yet: it is run again once the limit resets.
    else if (pausedIn?.kind === "limit") limit = { reason: pausedIn.reason, resetsAt: pausedIn.resetsAt };
    else if (run.status === "failed" && run.trial?.infrastructureFailure) ungraded("infrastructure", run.error!);
    else if (run.status === "failed") failed("failed", run.error!);
    else if (run.status === "cancelled" && timedOut)
      failed("timeout", `The Trial ran over its time limit of ${host.timeLimitMinutes} minutes`);
    else if (run.status !== "succeeded") ungraded("cancelled", "The Run was cancelled");
    // A judge shown the final Output alone would grade what the Trial claims, not what it left.
    else if (benchmarkCase.grader.type === "judge" && trial.diff === undefined)
      ungraded("unreadable", `The judge was not asked: its changes could not be read: ${trial.diffError}`);
    else {
      const left = repository;
      const { grade, said, unjudged, judged } = await gradeResult(
        benchmarkCase.grader,
        {
          directory: join(workspaceDir, left.path),
          hidden: await readHiddenFiles(git, benchmarkCase),
          shell,
          events: run.events,
          diff: async () => trial.diff!,
          changes: () => trialChanges(workspaceDir, left),
          ...(host.confine ? { confine: (directory: string) => host.confine!(directory, alias) } : {}),
        },
        {
          catalog: host.catalog,
          judges: host.judges,
          // The Trial is not run again for a judge's limit: the Measurement waits, and asks the judge again.
          async waitOut(limit) {
            // A stop lets a running Trial finish, but waits for no limit.
            if (!record.stopped) {
              pause(going, host.clock, limit);
              await host.save(record);
              await resumed(going, host.clock, () => host.save(record));
            }
            return !record.stopped && !host.closed();
          },
          closing: () => host.closed(),
        },
      );
      if (judged) {
        trial.judgeShown = judged.shown;
        trial.judgeScale = judged.scale;
        trial.judgements = judged.judgements;
      } else trial.graderOutput = said;
      if (grade === undefined) ungraded("judge", unjudged!);
      else {
        trial.grade = grade;
        trial.status = "graded";
      }
    }
  } catch (e) {
    ungraded("infrastructure", messageOf(e));
  } finally {
    await confinement?.close();
  }
  // Gone already, unless something of the Run that lingered made one again.
  if (repository) await removePathClones(workspaceDir, repository.path).catch(() => {});
  // A Run a limit cut short is run again, so there is nothing in it to look at.
  if (repository && (!record.keepTrialRepositories || limit)) {
    await removeTrialRepository(workspaceDir, repository.path);
    delete trial.repository;
  } else if (repository && host.confine) {
    // Out of reach of what its Grader left running, too. A move that fails takes nothing from the Trial's grade.
    await moveOutOfReach(workspaceDir, repository).then(
      (moved) => (trial.repository = moved.path),
      () => {},
    );
  }
  return limit;
}
