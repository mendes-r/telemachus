/** A Benchmark Run as it is asked for and kept: the shapes every part of running one shares. */
import type { CaseHashes } from "./benchmark-hashes.js";
import type { Calibration } from "./calibration.js";
import type { GraderCheck } from "./grader-check.js";
import type { JudgeScale } from "./judge-panel.js";
import type { Measurements } from "./measurements.js";
import type { ResolvedModel } from "./model-profile.js";
import type { Cost } from "./provider-catalog.js";
import type { Comparison, GuardrailLimits } from "./verdict.js";

/** The two sides of a legacy Benchmark Run, which measured two Setups and compared them as it went. */
export type CompareSide = "baseline" | "candidate";
export const SIDES: readonly CompareSide[] = ["baseline", "candidate"];
/** Which Setup of a Benchmark Run a Trial ran: `setup` is the one a Benchmark Run measures alone. */
export type Side = CompareSide | "setup";
/** Every side a Benchmark Run or a check can name. */
export const ALL_SIDES: readonly Side[] = [...SIDES, "setup"];
export const isSide = (name: string): name is Side => (ALL_SIDES as readonly string[]).includes(name);
/** The field of a Benchmark Run's record that keeps one side: the one Setup it measures is `measured`. */
export const sideKey = (side: Side): "baseline" | "candidate" | "measured" => (side === "setup" ? "measured" : side);

/** One side of a comparison: a Workflow, measured as the working copy has it (a Setup). */
export interface BenchmarkSide {
  workflowId: string;
  /** Reads the Setup from this commit, with no checkout, instead of from the working copy. */
  commit?: string;
}

/** A side as a Benchmark Run kept it. */
export interface MeasuredSide extends BenchmarkSide {
  /** Its Workflow file, relative to the Workspace root, as the Setup had it. */
  workflowFile?: string;
  /** The hash of its Setup. Absent in a Benchmark Run recorded before Setups. */
  setup?: string;
  /** Set when the Setup was read from this commit instead of the working copy; the Setup is kept as this id. */
  commit?: string;
  /**
   * The commit of the Workflow Version the Setup matches, as `workflowVersions` lists it; absent for a draft Setup.
   * For a Setup read from a commit, that commit.
   */
  version?: string;
}

/** A Benchmark's Grader check, with how the sides asked about don't match it. */
export interface BenchmarkCheck extends GraderCheck {
  /** Why a Benchmark Run of these sides would be refused, one mismatch each; empty without sides. */
  mismatches: string[];
  /** What of each side's Setup is not committed, by side: such a side is measured as it is, and is a draft. */
  uncommitted: Partial<Record<Side, string[]>>;
  /** Why Trials can't be confined on this machine: a Benchmark Run is refused unless it is run unconfined. */
  unconfinable?: string;
  /** How far the judges can be trusted, by the Calibration Labels, when a Case has a Judge Grader. */
  calibration?: Calibration;
}

/** What measures one Setup: a Benchmark Run that compares nothing. A Comparison is made later, from two of them. */
export interface MeasureRequest {
  benchmark: string;
  /** The Workflow, measured as the working copy has it, committed or not, or as `commit` has it. */
  workflowId: string;
  /** Reads the Setup from this commit, which is not checked out, instead of from the working copy. */
  commit?: string;
  /** Trials per Benchmark Case; 5 by default. */
  k?: number;
  /** How many Trials run at once, 1 to 8; 2 by default. */
  concurrency?: number;
  /** In USD, as `BenchmarkRunRequest.budget`. */
  budget?: number;
  keepTrialRepositories?: boolean;
  unconfined?: boolean;
  collectLabels?: boolean;
}

export interface BenchmarkRunRequest {
  benchmark: string;
  baseline: BenchmarkSide;
  candidate: BenchmarkSide;
  /** Trials per side per Benchmark Case; 5 by default. */
  k?: number;
  /**
   * The smallest gain worth having, as a win score: how many more pairs of Trials the candidate must win than lose, as
   * a share of them. 0.1, the default, is 10 pairs out of 100.
   */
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
  /**
   * Runs the Trials without Trial Confinement (ADR 0017): their shells reach whatever Telemachus can. Where there is no
   * sandbox, a start is refused without it.
   */
  unconfined?: boolean;
  /**
   * Runs the Trials of a Benchmark with a Judge Grader to have results to label, however little its judge is calibrated.
   * It gives no verdict.
   */
  collectLabels?: boolean;
}

/**
 * `failed` (the Run failed), `exhausted` (a Step ran out of attempts) and `timeout` (the Trial ran over its time limit)
 * are the Workflow's doing and grade 0. The others leave the Trial ungraded: `infrastructure` (the Provider or the
 * machine failed, twice), `cancelled` (the Operator ended its Run), `judge` (the judge could not be asked) and
 * `unreadable` (its changes could not be read, so no judge was asked). A subscription limit is neither: the Trial is run
 * again, or, when the judge hit it, the judge is asked again.
 */
export type TrialErrorKind =
  "failed" | "exhausted" | "timeout" | "infrastructure" | "cancelled" | "judge" | "unreadable";

/** What one judge said of one Trial. */
export interface Judgement {
  /** The judge, by the Model Profile as the Benchmark Run used it. */
  judge: ResolvedModel;
  /** From 0 to 1; absent when the judge could not be asked. */
  grade?: number;
  reasoning?: string;
  /** Why there is no grade. */
  error?: string;
  /** What asking it spent, every attempt; absent when Telemachus can't count it. */
  cost?: Cost;
}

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
  /** The Runs a subscription limit cut short, each run again: an infrastructure retry that is never a failure. */
  interrupted?: { runId?: string; error: string; measurements?: Measurements }[];
  /** The Run an infrastructure failure ended, which this one replaces. */
  retried?: { runId?: string; error: string; measurements?: Measurements };
  /** What it changed against what the Case starts from. */
  diff?: string;
  /**
   * Why there is no diff: the Trial left a repository git can't read. It has no bearing on the grade of a Grader that
   * doesn't read the diff; a Judge Grader's Trial has none.
   */
  diffError?: string;
  graderOutput?: string;
  /** What a Judge Grader's judges were shown of the Trial, exactly. */
  judgeShown?: string;
  /** Whether its Judge Grader grades pass or fail, or with a score; a Calibration Label of it is one or the other. */
  judgeScale?: JudgeScale;
  /** What each judge of a Judge Grader said; `grade` is what they come to. */
  judgements?: Judgement[];
  measurements?: Measurements;
  /** What the Simulated Operator spent answering its Operator Questions, when it was asked any. */
  operatorCost?: Cost;
  /** Its Trial repository, relative to the Workspace root, while it exists. */
  repository?: string;
}

/** Which Trial of a Benchmark Run. */
export interface TrialKey {
  case: string;
  side: Side;
  number: number;
}

export const findTrial = ({ trials }: BenchmarkRunRecord, at: TrialKey): TrialRecord | undefined =>
  trials.find((t) => t.case === at.case && t.side === at.side && t.number === at.number);

export interface BenchmarkRunRecord {
  id: string;
  benchmark: string;
  /** The commit the Benchmark was read at. */
  benchmarkCommit: string;
  /** The Setup a Benchmark Run measured alone. Absent in a legacy Benchmark Run, which has two sides. */
  measured?: MeasuredSide;
  /** The sides of a legacy Benchmark Run, which compared two Setups as it went. Absent when `measured` is there. */
  baseline?: MeasuredSide;
  candidate?: MeasuredSide;
  /** The hashes of each Benchmark Case and its Grader, by Case id, as they were when it started. */
  caseHashes?: Record<string, CaseHashes>;
  /** Trials per side per Benchmark Case. K, the margin and the concurrency are fixed at the start. */
  k: number;
  /** Absent in a Benchmark Run that measured one Setup: a Comparison chooses its own. */
  margin?: number;
  /**
   * `wins`: the verdict rests on the win score, and the margin is one. Absent in a Benchmark Run recorded before that:
   * its verdict rests on the mean grades, and its margin is on their scale.
   */
  verdictBy?: "wins";
  concurrency: number;
  /** The guardrail limits set at the start, if any. */
  guardrails?: GuardrailLimits;
  /** What each side's Steps resolved to, by Step id, once a Trial of the side has started. */
  models?: Partial<Record<Side, Record<string, ResolvedModel>>>;
  keepTrialRepositories: boolean;
  /** Its Trials ran without Trial Confinement: their verdict may rest on what they should not have reached. */
  unconfined?: true;
  /** The judges of the Benchmark's Judge Grader Cases, when it has any. */
  judges?: ResolvedModel[];
  /** How far the judges could be trusted when it started, which it ran under. */
  calibration?: Calibration;
  /** Set when it was run only to collect results to label: it has no `comparison`. */
  collectingLabels?: boolean;
  status: "running" | "finished" | "failed";
  /**
   * Set while a subscription limit holds every Trial back. `resetsAt` is the Provider's reset time, when it gives one;
   * the Benchmark Run goes on at `resumesAt`.
   */
  pause?: { reason: string; resetsAt?: string; resumesAt: string };
  /** In USD, as `BenchmarkRunRequest.budget`. */
  budget?: number;
  /** What the Runs that have ended spent against the budget, in USD. Only kept when there is one. */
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
  /** The Benchmark Cases that started from Starting Files instead of a Workspace commit. */
  fromStartingFiles?: string[];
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

/** The Setup a Trial of a Benchmark Run ran. */
export function sideOf(record: BenchmarkRunRecord, side: Side): MeasuredSide {
  const found = record[sideKey(side)];
  if (!found) throw new Error(`Benchmark Run ${record.id} has no ${side}`);
  return found;
}
