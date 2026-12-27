import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import { imageRefs, NO_IMAGES_HERE, WorkflowFailure, type HostImage, type ImageRef } from "./host.js";
import { HeldImages, readImages } from "./held-images.js";
import { emptyMeasurements, type Measure, type Measurements } from "./measurements.js";
import { isSpanContextValid } from "@opentelemetry/api";
import { Command, GraphRecursionError } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { buildGraph, type ApprovalDecision, type PauseRequest } from "./interpreter.js";
import {
  isFinished,
  isWaitingToBeFrozen,
  runState,
  streamIsOver,
  type ApprovalRecord,
  type DecidedPause,
  type RunPause,
  type RunState,
} from "./run-state.js";
import { whyNotResumable, type PathsUnderWay } from "./edited-workflow.js";
import { OperatorQuestions } from "./operator-questions.js";
import { RunningCalls } from "./running-calls.js";
import { allParallelPaths, needsWorktree, type ParallelPath } from "./parallel-paths.js";
import { discardPaths, keepPaths, PathWorktrees, type PathWorktree } from "./path-worktrees.js";
import { McpUsageError, startMcpHost, type McpHost, type McpUsageErrorCode } from "./mcp-host.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import type { Env } from "./providers.js";
import { fail, type Telemetry } from "./telemetry.js";
import type { SkillDef } from "./run-step.js";
import type { RunStore } from "./run-store.js";
import { KeptSessions } from "./kept-sessions.js";
import { GIT_TOO_OLD, type WorkspaceGit } from "./workspace-git.js";
import type { RunWorktree } from "./worktree-git.js";
import type { SkillResource } from "./resources.js";
import { ANSWERING_BY_DEFAULT, type RunInputDecl, type Workflow } from "./workflow-schema.js";
import type { WorkflowEntry } from "./workflows.js";
import { resolveModel, sameName, type ModelProfile, type ResolvedModel } from "./model-profile.js";
import type { WorkspaceProfiles } from "./model-profiles-file.js";
import type { Confinement } from "./confinement.js";
import { trialLaunch } from "./trial-repository.js";
import { TrialPathGit } from "./trial-paths.js";
import { readConfigs } from "./mcp.js";
import { versionOf } from "./draft-detection.js";
import { unusableProfileText } from "./validation.js";
import type { Judgement } from "./measurement-record.js";
import type { Grader } from "./benchmarks.js";
import type { JudgeScale } from "./judge-panel.js";

export type RunInputValue = string | number | boolean;
export type RunStatus = "running" | "paused" | "succeeded" | "failed" | "cancelled";

/**
 * What happened in a Run. `at` is when, on the events that say where the Run's time went: its visits, Turns and tool
 * calls. Absent in Runs saved before it was kept.
 */
export type RunEvent =
  | { type: "run-started"; at?: string }
  /**
   * `continues` names the Step whose context this Step carries on from (itself, for its own Kept Context); absent when
   * it starts fresh.
   */
  | { type: "step-started"; step: string; continues?: string; at?: string }
  /**
   * A Turn of the Step's current attempt has started; `turn` counts from 1. It ends when the attempt's next Turn starts
   * or, for the last one, at `turn-ended`. So a Turn holds the tool calls it requested, and its time outside them is the
   * model's: also the time after the last of them, as some Providers announce a Turn only at the model's first words.
   * With those (Claude Code), the session's start and the wait for the attempt's first Turn are inside no Turn: they lie
   * between `step-started`, or the previous attempt's `turn-ended`, and the first `turn`.
   */
  | { type: "turn"; step: string; turn: number; at?: string }
  /**
   * The last Turn of the Step's attempt is over: it gave an Output, used all its Turns, met a limit, failed or was
   * cancelled. Missing if Telemachus stopped during the Turn, and in Runs saved before it was kept.
   */
  | { type: "turn-ended"; step: string; at?: string }
  /** The Provider compacted the Step's context because it outgrew the model: the model may have lost detail. */
  | { type: "compacted"; step: string; tokensBefore?: number; tokensAfter?: number }
  /**
   * The model was given an Answer's text without its images, because the Provider refused them or the model is known not
   * to see any. `why` says which, in words that follow "was not read: ".
   */
  | { type: "image-left-out"; step: string; why: string }
  /**
   * For a Joining Step: a git repository at `path` that several paths changed, or that something else was in the way of,
   * is in the folder `at` of the Run's worktree as the path that begins at `from` left it.
   */
  | { type: "kept-aside"; step: string; path: string; from: string; at: string }
  /** Loaded on demand, or refused, it stands for the tool call that asked for it, which takes no time worth keeping. */
  | { type: "skill-loaded"; step: string; skill: string; how: "required" | "on-demand"; at?: string }
  | { type: "skill-refused"; step: string; skill: string; at?: string }
  | { type: "activity"; step: string; text: string }
  /** The model's reasoning as it streams, for those watching: never saved. An empty `text` says it is over. */
  | { type: "reasoning"; step: string; text: string }
  /**
   * A tool call is over, or was refused. `at` is when it ended. Calls of one Turn can overlap, and are kept in the order
   * they ended. A refused call takes no time: its `startedAt` equals its `at`. One the Run was cancelled under is
   * `failed`, and ends with the Run. An `ask_operator` call lasts as long as the Operator took: its time is the
   * Operator's, not a tool's, so one cancelled with the Run is told by its `question-answered` alone.
   */
  | {
      type: "tool-call";
      step: string;
      tool: string;
      args: unknown;
      result: string;
      refused?: boolean;
      failed?: boolean;
      startedAt?: string;
      at?: string;
    }
  | { type: "step-output"; step: string; output: string; at?: string }
  | { type: "attempt-failed"; step: string; attempt: number; maxAttempts: number; errors: string[]; output: string }
  /**
   * A Step waits on the Operator: to approve `output` at an approval Guard (approving leads `to` these Steps), or to be
   * resumed after a subscription limit stopped it or it ran out of attempts. The Run is paused, unless it waits in a
   * Parallel Path: `othersGoOn` then, and the Run is paused at the next `paths-stopped`. Each wait is announced once. In
   * Runs saved before an approval could lead to several Steps, `to` is a string. A Run saved before pauses had a `kind` announced an
   * approval by an `approval-requested` just before, and marked any other pause `resumable`.
   */
  | {
      type: "run-paused";
      at?: string;
      step: string;
      reason: string;
      kind?: RunPause["kind"];
      output?: string;
      to?: string | string[];
      resetsAt?: string;
      resumable?: boolean;
      othersGoOn?: true;
    }
  /** Every Parallel Path has arrived at the Joining Step or waits, and nothing is decided: the Run is paused. */
  | { type: "paths-stopped"; at?: string }
  /**
   * The Operator resumed a pause; the Step runs again from its start. `held` when a Parallel Path is running: then it
   * runs again at its `decision-applied`.
   */
  | { type: "run-resumed"; step: string; at?: string; held?: true }
  /** What the Operator decided about the Step while another Parallel Path was running takes effect: none is any more. */
  | { type: "decision-applied"; step: string; at?: string }
  /** Only in Runs saved before `run-paused` had a `kind`: the Output the pause that follows waits on. */
  | { type: "approval-requested"; step: string; output: string }
  /** `at` is absent in Runs saved before it was kept in the event. */
  | {
      type: "approval-decided";
      step: string;
      decision: "approved" | "rejected";
      comment?: string;
      at?: string;
      /** Decided while another Parallel Path was running: it takes effect at the Step's `decision-applied`. */
      held?: true;
      /** Set when a Measurement approved a Trial's Guard: no Operator decided it. */
      /** Stored in Run logs; the name predates the rename of "Benchmark Run" to Measurement. */
      by?: "benchmark-run";
    }
  /** The Operator switched answering on or off, or started the Run with it off. */
  | { type: "answering-changed"; answering: boolean }
  /** A Step put a question to the Operator and is waiting for the answer. */
  | {
      type: "question-asked";
      step: string;
      attempt: number;
      question: string;
      askedAt: string;
      /** Absent in Run records saved before questions had ids. */
      questionId?: string;
      /** Why its Answer can't hold images, in words that follow "Images can't be attached: ". Absent when it can. */
      noImages?: string;
    }
  /** The question is closed: answered, left unanswered because the Operator is not answering, refused, or cancelled with the Run. */
  | {
      type: "question-answered";
      step: string;
      attempt: number;
      question: string;
      /** Empty when the Operator answered with images alone. */
      answer?: string;
      /** The Answer's images, by name only: they are held in memory until the Run finishes, and never saved. */
      images?: ImageRef[];
      outcome: QuestionOutcome;
      askedAt: string;
      waitedMs: number;
      /** The `questionId` of the `question-asked` it closes. Absent in Run records saved before questions had ids. */
      questionId?: string;
    }
  | {
      type: "step-measured";
      step: string;
      /** When the work it measures ended. */
      at?: string;
      measure: Measure;
      /** OpenTelemetry span of the Step's last attempt. */ spanId?: string;
      /** The Step was interrupted by a subscription limit; a later measurement of it includes this one. */
      partial?: boolean;
      /** The Step failed the Run, or the Run was cancelled during it: it is never measured again. */
      failed?: boolean;
      /** A Step in another Parallel Path failed the Run, which stopped this one: it is never measured again. */
      stopped?: boolean;
    }
  | {
      type: "run-finished";
      status: "succeeded" | "failed" | "cancelled";
      error?: string;
      /** Set when a Trial's Run failed through no doing of its Workflow. */
      infrastructureFailure?: true;
      /** Telemachus had stopped during the Run, and found it so when it was started again: `at` is that moment. */
      foundStopped?: true;
      at?: string;
    };

export type QuestionOutcome = "answered" | "no-operator" | "cancelled" | "refused";

/** One Operator Question as the Run record keeps it. */
export interface OperatorQuestion {
  step: string;
  attempt: number;
  question: string;
  answer?: string;
  /** What is left of the Answer's images: their kind and size. */
  images?: ImageRef[];
  outcome: QuestionOutcome;
  askedAt: string;
  /** How long the Step waited, in milliseconds. */
  waitedMs: number;
  questionId?: string;
}

/** The Operator Questions the events close, in order: what the Run record's `questions` holds. */
export function questionsOf(events: RunEvent[]): OperatorQuestion[] {
  return events.flatMap((e) => {
    if (e.type !== "question-answered") return [];
    const { type: _type, ...question } = e;
    return [question];
  });
}

/** What a Reference Run's Grader made of its result. */
export interface ReferenceGrade {
  /** From 0 to 1. */
  grade: number;
  /** What the Grader printed or read, or what its judges said. */
  reasoning: string;
  /** What a Judge Grader's judges were shown and said, kept so that the Designer's label can calibrate them. */
  judged?: { shown: string; scale: JudgeScale; judgements: Judgement[] };
}

/**
 * What marks a Run as a Reference Run: the criteria it is graded by when it ends, and what became of it. Never given to
 * the Run's model, and never set by events.
 */
export interface ReferenceState {
  grader: Grader;
  /** `waiting` until the Designer freezes it into a Benchmark Case or discards it. */
  state: "waiting" | "frozen" | "discarded";
  graded?: ReferenceGrade;
  /** Why it could not be graded; the Designer may still change the criteria, which grades it again. */
  gradeError?: string;
  /** The last commit of the Run's branch when it ended: what its Grader graded. */
  result?: string;
  /** The Benchmark Case it was frozen as. */
  caseId?: string;
}

/**
 * A Run's record. Its status, error, pause, Outputs, measurements, approvals, questions, answering and Step spans are
 * the fold of its events (`runState`), written by `keepState` and never set by hand (ADR 0012).
 */
export interface RunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  /** Commit of the Workflow file the Run used. Absent for a Draft Run. */
  workflowVersion?: string;
  /** True when the Workflow file, or a skill a Step declares, had uncommitted changes at start: a Draft Run has no Workflow Version. */
  draft?: boolean;
  /** Which of the three made the Run a Draft, for the Draft badge's tooltip. Absent when `draft` is not true. */
  draftReason?: "workflow" | "skill" | "model-profile";
  /** The declared skill whose SKILL.md was uncommitted or untracked, when `draftReason` is "skill". */
  draftSkill?: string;
  /** The Model Profile with an uncommitted change, when `draftReason` is "model-profile". */
  draftModelProfile?: string;
  /**
   * By Step id, the Model Profile each Step named and the Provider and model it stood for when the Run started. Absent
   * in records saved before Model Profiles.
   */
  models?: Record<string, ResolvedModel>;
  /** The Workflow file the Run used, relative to the Workspace root. Absent on Runs recorded before it was kept. */
  workflowFile?: string;
  /** A Draft Run's Workflow as it was at start, since a Draft has no Workflow Version to read it back from. */
  draftWorkflow?: Workflow;
  inputs: Record<string, RunInputValue>;
  status: RunStatus;
  /** The Telemachus process that last drove the Run. Absent in records saved before it was kept. */
  pid?: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  outputs: Record<string, string>;
  measurements: Measurements;
  events: RunEvent[];
  /**
   * What the Run waits on the Operator for, the longest wait first; the Step says which is meant. Several when Parallel
   * Paths wait, and then also while the Run is running, in another path. Absent when it waits for nothing.
   */
  pauses?: RunPause[];
  /** OpenTelemetry trace of the Run, when tracing was on. */
  traceId?: string;
  /** OpenTelemetry span id of each Step's last attempt, by Step id. */
  stepSpans?: Record<string, string>;
  /** The Operator's decisions at approval Guards, in order. */
  approvals: ApprovalRecord[];
  /** False while the Operator is not answering Operator Questions. Absent means answering (`ANSWERING_BY_DEFAULT`). */
  answering?: boolean;
  /** Every Operator Question the Run's Steps asked, closed ones only, in order. */
  questions: OperatorQuestion[];
  /** The Run's own git branch and worktree. */
  branch?: string;
  worktree?: string;
  baseCommit?: string;
  /**
   * The branches and worktrees of Parallel Paths whose work is not on the Run's branch: of a Run in progress, the paths
   * under way; of one that ended before they joined, those that had changed something. They are gone once merged, or when
   * the Run is discarded. Absent when there are none.
   */
  pathWorktrees?: PathWorktree[];
  /** Set for a Reference Run. */
  reference?: ReferenceState;
  /** True once the Operator discarded the Run's branch and worktree. */
  discarded?: boolean;
  /**
   * Set for a Trial, which has no branch or worktree of the Workspace: its Measurement, and its Trial repository,
   * relative to the Workspace root.
   */
  trial?: {
    /** Stored in Run records written before the rename of "Benchmark Run" to Measurement: the key keeps its name. */
    benchmarkRunId: string;
    repository: string;
    /** Set when the Trial's Run failed through no doing of its Workflow: its Measurement retries it. */
    infrastructureFailure?: true;
  };
}

/**
 * Where a Run reads its Workflow and Resources from: the Workspace, or a Trial's repository. A resumed Run reads from
 * the same place it started in.
 */
export interface RunSource {
  workflow(id: string): Promise<WorkflowEntry | undefined>;
  modelProfiles(): Promise<WorkspaceProfiles>;
  workspaceContext(): Promise<{ path: string; content: string }[]>;
  skills(): Promise<SkillDef[]>;
  /** The Workspace or the Trial's repository itself, where the MCP configuration is read. */
  dir: string;
}

/** What a Measurement gives to start a Trial. */
export interface TrialStart {
  /** The Run's id, which names its Trial repository too. */
  id: string;
  workflowId: string;
  /** The Workflow Version the Trial repository holds; absent when it holds a draft Setup. */
  version?: string;
  inputs: Record<string, unknown>;
  measurementId: string;
  /** The Trial repository, relative to the Workspace root. */
  repository: string;
  /** The commit its repository's branch starts at. */
  baseCommit: string;
  /** What its processes are launched through. Absent in an unconfined Measurement. */
  confinement?: Confinement;
  /** Confines a Parallel Path of it to a folder of its own, by absolute path. Absent in an unconfined Measurement. */
  confine?(repository: string): Promise<Confinement>;
  /**
   * Answers its Operator Questions in place of a person. Absent when nothing in the Trial may ask: then nobody answers.
   * A failure of it fails the Trial as an infrastructure failure.
   */
  operator?: (question: string, signal: AbortSignal) => Promise<string>;
}

export interface RunHandle {
  id: string;
  done: Promise<RunRecord>;
}

export type EngineErrorCode =
  | "benchmark-measuring"
  | "workflow-has-benchmark"
  | "invalid-connection"
  | "unknown-workflow"
  | "unknown-commit"
  | "unknown-workflow-template"
  | "invalid-workflow"
  | "invalid-inputs"
  | "unknown-model-profile"
  | "invalid-model-profile"
  | "model-profile-exists"
  | "model-profile-in-use"
  | "model-profiles-unreadable"
  | "workflow-unreadable"
  | "model-profile-unusable"
  | "unknown-run"
  | "run-active"
  | "run-discarded"
  | "run-is-trial"
  | "unknown-benchmark"
  | "invalid-benchmark"
  | "uncommitted-benchmark"
  | "uncommitted-workflow"
  | "unknown-benchmark-case"
  | "invalid-reference-run"
  | "not-a-reference-run"
  | "unknown-workflow-version"
  | "unknown-measurement"
  | "invalid-measurement"
  | "incompatible-measurement"
  | "unenforceable-budget"
  | "measurement-not-active"
  | "measurement-not-finished"
  | "unknown-benchmark-result"
  | "invalid-comparison"
  | "grader-check-failed"
  | "uncalibrated-judge"
  | "simulated-operator-required"
  | "invalid-calibration-label"
  | "missing-shell"
  | "git-too-old"
  | "workflow-changed"
  | "unknown-parallel-path"
  | "confinement-unavailable"
  | "not-awaiting-approval"
  | "not-awaiting-answer"
  | "answer-required"
  | "invalid-image"
  | "answering-required"
  | "not-resumable"
  | "run-not-active"
  | "comment-required"
  | "step-required"
  | "invalid-question"
  | "provider-unusable"
  | "invalid-retrospective"
  | "retrospective-active"
  | "retrospective-not-active"
  | "unknown-retrospective"
  | "limit-reached"
  | "model-failed"
  | "unknown-skill"
  | "skill-not-editable"
  | "invalid-skill-name"
  | "invalid-skill-location"
  | "skill-exists"
  | "benchmarks-not-shareable"
  | "benchmark-conflicts"
  | "benchmark-share-failed"
  | McpUsageErrorCode;

/** A problem the person asking can fix: raised before a Run starts, or when the Guide can't answer. */
export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

/** Why a Run that Telemachus stopped during has failed. */
const STOPPED_DURING_RUN = "Telemachus stopped while this Run was going";

/**
 * Whether Telemachus stopped during the Run this event ends, so that its time is not when the Run stopped. In records
 * saved before `foundStopped` was kept only the error says so, in these words.
 */
export const wasFoundStopped = (end: Extract<RunEvent, { type: "run-finished" }>): boolean =>
  end.foundStopped ?? end.error === STOPPED_DURING_RUN;

/** Whether another process, still alive, is the one named. Signal 0 only asks; EPERM means it exists. */
export function drivenElsewhere(pid: number | undefined): boolean {
  if (pid === undefined || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The Parallel Paths of a Workflow that work in a worktree of their own. One that has a worktree keeps it, also when the
 * Workflow was changed while the Run was paused.
 */
const pathsApart = (
  workflow: Workflow,
  { pathWorktrees = [] }: Pick<RunRecord, "pathWorktrees"> = {},
): ParallelPath[] => {
  const has = (path: ParallelPath) => pathWorktrees.some((p) => p.first === path.first && !p.merged);
  return allParallelPaths(workflow).filter((path) => has(path) || needsWorktree(workflow, path));
};

/**
 * How many nodes the graph of a Run with Parallel Paths may go through without a pause: LangGraph's own limit is 25. A
 * round of paths goes through five where it would be three without those that start and join them, so the same loops are
 * allowed.
 */
const NODES_WITH_PATHS = 42;

/** Why a Workflow that is not valid can't run: its unusable Model Profiles, each once, or all of its problems. */
function notRunnable(workflowId: string, entry: WorkflowEntry | undefined): EngineError {
  const unusable = new Map<string, string>();
  for (const issue of entry?.issues ?? [])
    if (issue.rule === "unusable-model-profile") unusable.set(issue.modelProfile!, unusableProfileText(issue));
  if (unusable.size === 0)
    return new EngineError("invalid-workflow", `Workflow "${workflowId}" is not valid`, entry?.problems ?? []);
  const problems = [...unusable.values()];
  return new EngineError("model-profile-unusable", problems.join("; "), problems);
}

/**
 * What each Step runs on. A Step `recorded` under the same name keeps what it resolved to when the Run started, so a
 * resumed Run does not change model under the Operator.
 */
function resolveModels(
  workflow: Workflow,
  profiles: ModelProfile[],
  recorded: Record<string, ResolvedModel> = {},
): Record<string, ResolvedModel> {
  return Object.fromEntries(
    workflow.steps.map((step) => {
      const before = recorded[step.id];
      const model = before && sameName(before.profile, step.model) ? before : resolveModel(profiles, step.model);
      // Validation has passed, but the file may have changed since: say so, rather than start on nothing.
      if (!model)
        throw new EngineError(
          "unknown-model-profile",
          `Step "${step.id}" names Model Profile "${step.model}", which this Workspace does not define`,
        );
      return [step.id, model];
    }),
  );
}

export function validateInputs(
  decls: RunInputDecl[],
  inputs: Record<string, unknown>,
  declarer: "Workflow" | "Benchmark" = "Workflow",
): string[] {
  const problems: string[] = [];
  for (const d of decls) {
    const v = inputs[d.name];
    if (v === undefined || v === null || v === "") {
      if (d.required) problems.push(`Input "${d.name}" is required`);
    } else if (typeof v !== d.type || (d.type === "number" && !Number.isFinite(v))) {
      problems.push(`Input "${d.name}" must be a ${d.type}`);
    }
  }
  const declared = new Set(decls.map((d) => d.name));
  for (const k of Object.keys(inputs))
    if (!declared.has(k)) problems.push(`Input "${k}" is not declared by the ${declarer}`);
  return problems;
}

/** Writes the fold of the record's events into the record's own fields: the one place they are set (ADR 0012). */
export function keepState(record: RunRecord): RunState {
  const state = runState(record.events);
  record.status = state.status;
  record.outputs = state.outputs;
  record.measurements = state.measurements;
  record.approvals = state.approvals;
  record.questions = state.questions;
  record.answering = state.answering;
  const optional = {
    error: state.error,
    pauses: state.pauses.length ? state.pauses : undefined,
    stepSpans: Object.keys(state.stepSpans).length ? state.stepSpans : undefined,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value === undefined) delete record[key as keyof typeof optional];
    else Object.assign(record, { [key]: value });
  }
  if (record.trial) {
    const { infrastructureFailure: _, ...trial } = record.trial;
    record.trial = { ...trial, ...(state.infrastructureFailure ? { infrastructureFailure: true as const } : {}) };
  }
  return state;
}

/** Gives their time to the events that say when they happened, unless they came with it. */
function stamp(event: RunEvent): void {
  switch (event.type) {
    case "run-started":
    case "step-started":
    case "turn":
    case "turn-ended":
    case "skill-loaded":
    case "skill-refused":
    case "tool-call":
    case "step-output":
    case "step-measured":
    case "run-paused":
    case "paths-stopped":
    case "run-resumed":
    case "decision-applied":
    case "run-finished":
      event.at ??= new Date().toISOString();
  }
}

/**
 * The Steps whose Turn is still under way, several in Parallel Paths. A Turn without a time is left out: it was saved
 * before Turns had an end.
 */
function stepsInTurn(events: RunEvent[]): string[] {
  const inTurn = new Set<string>();
  for (const e of events)
    if (e.type === "turn" && e.at) inTurn.add(e.step);
    else if (e.type === "turn" || e.type === "turn-ended") inTurn.delete(e.step);
  return [...inTurn];
}

/** A pause the graph stopped in, by LangGraph's own id of it. */
type PendingPause = { id?: string; value: PauseRequest };

/** What the Operator decided about a Step's pause. */
type Decision = { step: string; decision: DecidedPause["decision"]; comment?: string };

/**
 * What a graph stopped in `pending` goes on with. When there are several pauses only the decided ones go on: the others
 * are still pending once the graph stops again.
 */
function resumption(pending: PendingPause[], decisions: Decision[]): unknown {
  const valueOf = ({ decision, comment }: Decision): ApprovalDecision | true =>
    decision === "resumed"
      ? true
      : { approved: decision === "approved", ...(comment !== undefined ? { comment } : {}) };
  const [only] = decisions;
  if (pending.length <= 1 && only) return valueOf(only);
  const values = pending.flatMap(({ id, value }) => {
    const decision = decisions.find((d) => d.step === value.step);
    return decision && id ? [[id, valueOf(decision)] as const] : [];
  });
  return Object.fromEntries(values);
}

/** How the Operator's decision is announced; `held` is added when it can't take effect yet. */
type DecisionEvent = Extract<RunEvent, { type: "approval-decided" | "run-resumed" }>;

const decisionOf = (e: DecisionEvent): Decision =>
  e.type === "run-resumed" ? { step: e.step, decision: "resumed" } : e;

/** Keeps an event, with its time, in the Run's record and the record's fields in step with it. */
function keepEvent(record: RunRecord, event: RunEvent): void {
  stamp(event);
  record.events.push(event);
  keepState(record);
}

/** The event announcing a pause. */
function pauseEvent(pause: PauseRequest): Extract<RunEvent, { type: "run-paused" }> {
  if (pause.kind === "approval")
    return {
      type: "run-paused",
      kind: "approval",
      step: pause.step,
      reason: `Waiting for the Operator to approve Step "${pause.step}"`,
      output: pause.output,
      to: pause.to,
    };
  return {
    type: "run-paused",
    kind: pause.kind,
    step: pause.step,
    reason: pause.reason,
    ...(pause.kind === "limit" && pause.resetsAt ? { resetsAt: pause.resetsAt } : {}),
  };
}

type Listener = (event: RunEvent) => void;

/** A question a Step is waiting on. Answered in the order asked. */
interface LiveRun {
  record: RunRecord;
  questions: OperatorQuestions;
  calls: RunningCalls;
  listeners: Set<Listener>;
  abort: AbortController;
  /** Records an event on the Run and tells its listeners. */
  emit: Listener;
  done?: Promise<RunRecord>;
}

type Checkpointer = BaseCheckpointSaver & { deleteThread(threadId: string): Promise<void>; close?(): void };

export class Runs {
  private live = new Map<string, LiveRun>();
  /** Runs a change is being applied to, and when it is over: a second one is refused, or waits, rather than lost. */
  private changing = new Map<string, Promise<void>>();
  /** By Run id, the images its Answers held, until it finishes. Kept across its pauses, and only in memory. */
  private images = new Map<string, HeldImages>();
  private saver?: Checkpointer;

  constructor(
    private deps: {
      store: RunStore;
      git: WorkspaceGit;
      env: Env;
      workspaceDir: string;
      catalog: ProviderCatalog;
      telemetry: Telemetry;
      /** What a Run reads: the Workspace, or the Trial repository named, relative to the Workspace root. */
      source(repository?: string): RunSource;
      /** Every skill in the Inventory, with its path, used to find a Step's declared skills on disk for Draft detection. */
      skillResources(): Promise<SkillResource[]>;
      /** Locates a POSIX shell; undefined when there is none. */
      findShell(): string | undefined;
      /** Opens the durable graph checkpointer; called once, on first use. */
      openCheckpointer(): Checkpointer;
      /** Grades a finished Reference Run's result with its Grader, and keeps the grade in its record. Never throws. */
      gradeReference?(record: RunRecord): Promise<void>;
      /**
       * Told that a finished Run is being deleted, before its record is: what is kept beside the Run goes with it.
       * `deleteRecord` deletes the record.
       */
      deleting?(id: string, deleteRecord: () => Promise<void>): Promise<void>;
      /** Called after the Run list has changed: a Run started or resumed, paused, finished, was cancelled or discarded. */
      changed?(): void;
    },
  ) {}

  async start(
    workflowId: string,
    inputs: Record<string, unknown>,
    options: { answering?: boolean; reference?: ReferenceState } = {},
  ): Promise<RunHandle> {
    const source = this.deps.source();
    const { entry, workflow, shellPath, profiles } = await this.prepare(source, workflowId, inputs);
    await this.checkGit(workflow);
    const record: RunRecord = {
      ...this.newRecord(randomUUID(), workflowId, workflow, profiles, entry.file, inputs),
      ...(await versionOf(this.deps, { file: entry.file, workflow, profiles })),
      ...(options.answering === false ? { answering: false } : {}),
      ...(options.reference ? { reference: options.reference } : {}),
    };
    const host = await this.startHost(record, workflow, source);
    return this.drive(record, workflow, host, shellPath);
  }

  /**
   * Starts a Trial: a Run that reads everything from a Trial repository and works in it, with answering off and its
   * Guards approved by the Measurement. It is a Run in every other respect.
   */
  async startTrial(trial: TrialStart): Promise<RunHandle> {
    const source = this.deps.source(trial.repository);
    const { entry, workflow, shellPath, profiles } = await this.prepare(source, trial.workflowId, trial.inputs);
    const record: RunRecord = {
      ...this.newRecord(trial.id, trial.workflowId, workflow, profiles, entry.file, trial.inputs),
      ...(trial.version
        ? { workflowVersion: trial.version }
        : { draft: true as const, draftWorkflow: workflow, draftReason: "workflow" as const }),
      ...(trial.operator ? {} : { answering: false }),
      trial: { benchmarkRunId: trial.measurementId, repository: trial.repository },
    };
    const host = await this.startHost(record, workflow, source, trial.confinement);
    return this.drive(record, workflow, host, shellPath, undefined, trial);
  }

  private async checkGit(workflow: Workflow): Promise<void> {
    if (pathsApart(workflow).length > 0 && !(await this.deps.git.canMerge()))
      throw new EngineError("git-too-old", GIT_TOO_OLD);
  }

  /** Checks a Workflow and its Run Inputs against where the Run reads from. */
  private async prepare(source: RunSource, workflowId: string, inputs: Record<string, unknown>) {
    const entry = await source.workflow(workflowId);
    if (!entry) throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" in this Workspace`);
    if (!entry.valid || !entry.workflow) throw notRunnable(workflowId, entry);
    const workflow = entry.workflow;

    const problems = validateInputs(workflow.inputs, inputs);
    if (problems.length > 0) throw new EngineError("invalid-inputs", problems.join("; "), problems);

    const shellPath = this.preflight(workflow);
    const profiles = await source.modelProfiles();
    return { entry, workflow, shellPath, profiles };
  }

  private newRecord(
    id: string,
    workflowId: string,
    workflow: Workflow,
    profiles: WorkspaceProfiles,
    file: string | undefined,
    inputs: Record<string, unknown>,
  ): RunRecord {
    return {
      id,
      workflowId,
      workflowName: workflow.name,
      models: resolveModels(workflow, profiles.profiles),
      ...(file ? { workflowFile: file } : {}),
      inputs: inputs as Record<string, RunInputValue>,
      status: "running",
      startedAt: new Date().toISOString(),
      outputs: {},
      measurements: emptyMeasurements(),
      events: [],
      approvals: [],
      questions: [],
    };
  }

  /** Checks what a Run needs from this machine before it starts or resumes. Returns the shell path, if any Step needs one. */
  private preflight(workflow: Workflow): string | undefined {
    const needsShell = workflow.steps.some((s) => s.shell);
    const shellPath = needsShell ? this.deps.findShell() : undefined;
    if (needsShell && !shellPath) throw new EngineError("missing-shell", MISSING_SHELL_MESSAGE);
    return shellPath;
  }

  /**
   * Starts the MCP servers of the Run's Steps where the Run works, so that their relative paths are the Run's own. A new
   * Run gets its worktree here if it uses any; it is discarded again when they don't start, as there is then no Run.
   * Those of a Parallel Path with a worktree of its own start with the path.
   */
  private async startHost(
    record: RunRecord,
    workflow: Workflow,
    { dir }: RunSource,
    /** A confined Trial's: its MCP servers start in it. */
    confinement?: Confinement,
  ): Promise<McpHost> {
    let created: RunWorktree | undefined;
    const workDir = async () => {
      if (record.trial) return dir;
      if (!record.worktree) {
        created = await this.deps.git.createWorktree(record.id);
        Object.assign(record, created);
      }
      return this.deps.git.absolute(record.worktree!);
    };
    try {
      const apart = pathsApart(workflow, record).flatMap((p) => p.steps);
      const here = workflow.steps.filter((s) => !apart.includes(s.id));
      return await startMcpHost(() => readConfigs(dir), this.deps.env, here, workDir, confinement);
    } catch (e) {
      if (created) await this.deps.git.discard(created).catch(() => {});
      if (e instanceof McpUsageError) throw new EngineError(e.code, e.message, e.problems);
      throw e;
    }
  }

  private checkpointer(): Checkpointer {
    return (this.saver ??= this.deps.openCheckpointer());
  }

  /**
   * Runs the Run's graph from its start, or, when `resume` is given, from the pause it is in.
   * The MCP host is stopped whenever the Run stops, whether it finished, paused or was cancelled.
   */
  private drive(
    record: RunRecord,
    workflow: Workflow,
    host: McpHost,
    shellPath: string | undefined,
    /** What the Operator decided about one of its pauses. */
    resume?: DecisionEvent,
    trial?: TrialStart,
  ): RunHandle {
    const listeners = new Set<Listener>();
    const abort = new AbortController();
    // A Trial is answered by a Simulated Operator, in text, or by nobody.
    const images = record.trial ? undefined : (this.images.get(record.id) ?? new HeldImages());
    if (images) this.images.set(record.id, images);
    const questions = new OperatorQuestions({
      emit: (event) => emit(event),
      // A new Run's setting is in the record it starts from; a resumed Run's is the fold of its events, kept there too.
      answering: record.answering ?? ANSWERING_BY_DEFAULT,
      signal: abort.signal,
      ...(images ? { images } : {}),
      ...(trial?.operator ? { answerer: trial.operator } : {}),
    });
    const calls = new RunningCalls((event) => emit(event));
    const entry: LiveRun = { record, questions, calls, listeners, abort, emit: (event) => emit(event) };
    record.pid = process.pid;
    this.live.set(record.id, entry);
    this.deps.changed?.();
    /** Set once the graph has failed: the work it stopped may go on for a while. */
    let failed = false;
    const emit: Listener = (event) => {
      if (abort.signal.aborted || failed) return; // a cancelled or failed Run's lingering work says nothing more
      if (event.type !== "reasoning") keepEvent(record, event);
      for (const l of listeners) l(event);
    };

    entry.done = (async () => {
      const runSpan = this.deps.telemetry.runSpan({
        id: record.id,
        workflowName: workflow.name,
        workflowId: record.workflowId,
      });
      const traced = runSpan.spanContext();
      if (isSpanContextValid(traced)) record.traceId = traced.traceId;
      let wt: RunWorktree | undefined =
        record.branch && record.worktree && record.baseCommit
          ? { branch: record.branch, worktree: record.worktree, baseCommit: record.baseCommit }
          : undefined;
      const source = this.deps.source(record.trial?.repository);
      // Sessions the hosts keep for Context Bounds live only as long as this drive of the Run.
      const kept = new KeptSessions();
      // A new Run started with answering off says so as its second event; its record holds the setting until then.
      const startsNotAnswering = !resume && record.answering === false;
      // How the Run ends, when it ends by failing or being cancelled; and whether the graph stopped to wait.
      let ending: { status: "failed" | "cancelled"; error?: string; infrastructureFailure?: true } | undefined;
      let paused = false;
      let pathWorktrees: PathWorktrees | undefined;
      let trialPaths: TrialPathGit | undefined;
      try {
        emit(resume ?? { type: "run-started" });
        if (startsNotAnswering) emit({ type: "answering-changed", answering: false });
        // A Trial works in its Trial repository, made for it, so it has no worktree or branch of the Workspace.
        if (!wt && !record.trial) {
          wt = await this.deps.git.createWorktree(record.id);
          Object.assign(record, wt);
        }
        await this.deps.store.save(record);
        const all = allParallelPaths(workflow).map((p) => p.first);
        if (all.length > 0) {
          if (trial)
            trialPaths = new TrialPathGit({ ...trial, workspaceDir: this.deps.workspaceDir, signal: abort.signal });
          // A Trial's configuration is read before any Step of it runs, which could make it a link to somewhere else.
          const configs = trial && (await readConfigs(source.dir));
          pathWorktrees = new PathWorktrees({
            git: trialPaths ?? this.deps.git,
            record: trialPaths?.record ?? (record as RunRecord & RunWorktree),
            all,
            apart: pathsApart(workflow, record).map((p) => p.first),
            // A Trial's paths don't outlive it, so its record lists none.
            save: async () => {
              if (!trial) await this.deps.store.save(record);
            },
            startHost: (steps, dir) =>
              startMcpHost(
                async () => configs ?? readConfigs(source.dir),
                this.deps.env,
                steps,
                async () => dir,
                trialPaths?.confinementOf(dir),
              ),
            signal: abort.signal,
          });
        }
        const graph = buildGraph(workflow, {
          models: record.models!,
          hostFor: (spec) => this.deps.catalog.adapterFor(spec),
          workspaceContext: await source.workspaceContext(),
          skills: await source.skills(),
          skillsNow: () => source.skills(),
          runInputs: record.inputs,
          toolsFor: (step) => host.toolsFor(step),
          costOf: (spec, usage) => this.deps.catalog.costOf(spec, usage),
          telemetry: this.deps.telemetry,
          runSpan,
          runId: record.id,
          worktreeDir: record.trial
            ? join(this.deps.workspaceDir, record.trial.repository)
            : this.deps.git.absolute(wt!.worktree),
          ...(pathWorktrees ? { pathWorktrees } : {}),
          ...(record.trial ? { launch: trialPaths?.launch ?? trialLaunch(trial?.confinement) } : {}),
          shellPath,
          checkpointer: this.checkpointer(),
          signal: abort.signal,
          emit,
          onPathWaiting: (pause) => {
            // One it already waits in is announced once. A Trial's approval is no wait: it is given below.
            if (record.pauses?.some((p) => p.step === pause.step) || (record.trial && pause.kind === "approval"))
              return;
            emit({ ...pauseEvent(pause), othersGoOn: true });
            this.deps.changed?.();
          },
          calls,
          questions,
          ...(images ? { images } : {}),
          kept,
        });
        const cancelled = new Promise<never>((_, reject) =>
          abort.signal.addEventListener("abort", () => reject(new Error("Run cancelled by the Operator")), {
            once: true,
          }),
        );
        cancelled.catch(() => {});
        const config = {
          configurable: { thread_id: record.id },
          ...(pathWorktrees ? { recursionLimit: NODES_WITH_PATHS } : {}),
        };
        let input: Parameters<typeof graph.invoke>[0] = {};
        if (resume) {
          const pending = (await graph.getState(config)).tasks.flatMap((t) => t.interrupts as PendingPause[]);
          input = new Command({ resume: resumption(pending, [decisionOf(resume)]) });
        }
        for (;;) {
          const invoking = graph.invoke(input, { ...config, signal: abort.signal });
          invoking.catch(() => {});
          const result = (await Promise.race([invoking, cancelled])) as { __interrupt__?: PendingPause[] };
          const pending = result.__interrupt__ ?? [];
          if (pending.length === 0) break;
          // What was decided while paths were running takes effect now that none is.
          const decisions: Decision[] = runState(record.events).decided;
          for (const { step } of decisions) emit({ type: "decision-applied", step });
          // Nobody watches a Trial: its Guards are approved, without a pause, and the record says by whom.
          for (const { value } of record.trial ? pending : []) {
            if (value.kind !== "approval") continue;
            const approved = { step: value.step, decision: "approved" as const };
            emit({ type: "approval-decided", ...approved, at: new Date().toISOString(), by: "benchmark-run" });
            decisions.push(approved);
          }
          if (decisions.length > 0) {
            input = new Command({ resume: resumption(pending, decisions) });
            continue;
          }
          paused = true;
          // A Parallel Path has announced its own pause: what is left to say is that none is running.
          const [first] = pending;
          if (record.pauses?.some((p) => p.step === first!.value.step)) emit({ type: "paths-stopped" });
          else emit(pauseEvent(first!.value));
          break;
        }
      } catch (e) {
        failed = true;
        if (abort.signal.aborted) ending = { status: "cancelled" };
        else {
          ending = { status: "failed", error: e instanceof Error ? e.message : String(e) };
          // A loop that never ends is stopped by the graph's own limit, and is the Workflow's doing too.
          if (record.trial && !(e instanceof WorkflowFailure || e instanceof GraphRecursionError))
            ending.infrastructureFailure = true;
          fail(runSpan, e);
        }
      } finally {
        // Finished, failed, cancelled or paused: nothing will resume a kept session now (a resumed Run replays).
        await kept.endAll();
        await host.stop();
      }
      runSpan.end();
      // What a cancelled Run was making or merging is let finish first, so that nothing changes a branch after this.
      await pathWorktrees?.settled();
      // The branch carries the Run's work, so the Operator can diff it.
      if (wt) await this.deps.git.commitWork(wt, `Run ${record.id}`).catch(() => {});
      if (trialPaths) await trialPaths.end().catch(() => {});
      else await pathWorktrees?.stop({ paused: paused && !ending && !abort.signal.aborted }).catch(() => {});
      if (paused && !ending && !abort.signal.aborted) {
        // Not finished: the pause is already announced by "run-paused"; the checkpoint keeps the Run's state.
        await this.deps.store.save(record);
        this.live.delete(record.id);
        this.deps.changed?.();
        return record;
      }
      this.images.delete(record.id);
      // A Run cancelled in the instant between pausing and being saved is cancelled, not paused.
      if (paused) ending ??= { status: "cancelled" };
      record.finishedAt = new Date().toISOString();
      // Persist before announcing the end, so a client that sees "run-finished" can rely on the stored Run.
      const finished: RunEvent = {
        type: "run-finished",
        status: ending?.status ?? "succeeded",
        ...(ending?.error ? { error: ending.error } : {}),
        ...(ending?.infrastructureFailure ? { infrastructureFailure: true } : {}),
      };
      keepEvent(record, finished);
      await this.deps.store.save(record);
      await this.checkpointer().deleteThread(record.id);
      for (const l of listeners) l(finished);
      // A Reference Run is graded once it has ended, succeeded or failed; the Run is not done until it is.
      if (record.reference && finished.status !== "cancelled" && this.deps.gradeReference) {
        this.deps.changed?.();
        await this.deps.gradeReference(record);
        await this.deps.store.save(record);
      }
      this.live.delete(record.id);
      this.deps.changed?.();
      return record;
    })();
    return { id: record.id, done: entry.done };
  }

  /**
   * Approves the Output a Run waits on; it continues along the Transition. `step` says whose Output: it is needed when
   * several wait.
   */
  approve(id: string, step?: string): Promise<RunHandle> {
    return this.decideApproval(id, step, { decision: "approved" });
  }

  /** Rejects the Output with a comment; the Run goes back into the Step with the comment as feedback. */
  reject(id: string, comment: string, step?: string): Promise<RunHandle> {
    const trimmed = comment.trim();
    if (!trimmed) return Promise.reject(new EngineError("comment-required", "A rejection needs a comment"));
    return this.decideApproval(id, step, { decision: "rejected", comment: trimmed });
  }

  private decideApproval(
    id: string,
    step: string | undefined,
    decided: Pick<ApprovalRecord, "decision" | "comment">,
  ): Promise<RunHandle> {
    const refused = () => new EngineError("not-awaiting-approval", `Run "${id}" is not waiting for approval`);
    const at = new Date().toISOString();
    return this.decide(id, step, refused, (pause) =>
      pause.kind === "approval" ? { type: "approval-decided", step: pause.step, ...decided, at } : undefined,
    );
  }

  /** Runs the Step that a subscription limit or its last attempt stopped, then carries on with the Run. */
  resume(id: string, step?: string): Promise<RunHandle> {
    const refused = () => new EngineError("not-resumable", `Run "${id}" is not paused in a way that can be resumed`);
    return this.decide(id, step, refused, (pause) =>
      pause.kind === "approval" ? undefined : { type: "run-resumed", step: pause.step },
    );
  }

  /**
   * Gives the Operator's answer to a question a Step is waiting on: the one `questionId` names, else the oldest. One that
   * is closed by now is refused, never given to another.
   */
  async answer(id: string, text: string, given: readonly string[] = [], questionId?: string): Promise<void> {
    const live = this.live.get(id);
    if (!live) {
      if (!(await this.deps.store.get(id))) throw new EngineError("unknown-run", `No Run "${id}"`);
      throw new EngineError("run-not-active", `Run "${id}" is not running`);
    }
    const answer = text.trim();
    if (!answer && given.length === 0) throw new EngineError("answer-required", "An answer can't be empty");
    const waiting = live.questions.waiting(questionId);
    if (!waiting) throw new EngineError("not-awaiting-answer", `Run "${id}" is not waiting for an answer`);
    const held = this.images.get(id);
    let refs: ImageRef[] = [];
    if (given.length > 0) {
      const refused = waiting.noImages ?? (held ? undefined : NO_IMAGES_HERE);
      if (refused) throw new EngineError("invalid-image", `Images can't be attached: ${refused}`);
      const read = readImages(given);
      if ("problem" in read) throw new EngineError("invalid-image", read.problem);
      held!.add(read.images);
      refs = imageRefs({ text: answer, images: read.images }).images ?? [];
    }
    live.questions.answer(answer, refs, waiting.id);
  }

  /** An image of one of the Run's Answers, while the Run is unfinished and Telemachus has not been restarted since. */
  image(id: string, image: string): HostImage | undefined {
    return this.images.get(id)?.get(image);
  }

  /**
   * Says whether the Operator is answering this Run's Operator Questions. Turning it off answers every waiting
   * question at once. Works on a running or a paused Run; the setting is kept in the Run's record.
   */
  async setAnswering(id: string, answering: boolean): Promise<void> {
    if (typeof answering !== "boolean")
      throw new EngineError("answering-required", "Say whether the Operator is answering: true or false");
    const noAnswers = () =>
      new EngineError("run-is-trial", `Run "${id}" is a Trial: its Operator Questions are never answered`);
    const live = this.live.get(id);
    if (live?.record.trial) throw noAnswers();
    if (live) {
      // The switch is announced as an event, which keeps the record's setting.
      await live.questions.setAnswering(answering, () => this.deps.store.save(live.record));
      return;
    }
    const record = await this.deps.store.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.trial) throw noAnswers();
    if (record.status !== "paused") throw new EngineError("run-not-active", `Run "${id}" is not running or paused`);
    keepEvent(record, { type: "answering-changed", answering });
    await this.deps.store.save(record);
    this.deps.changed?.();
  }

  /**
   * Decides one of a Run's pauses. A paused Run goes on from it. While a Parallel Path is running the decision is kept,
   * and takes effect when none is. `event` is undefined for a pause that is not of the kind being decided.
   */
  private async decide(
    id: string,
    step: string | undefined,
    refused: () => EngineError,
    event: (pause: RunPause) => DecisionEvent | undefined,
  ): Promise<RunHandle> {
    // Two paths may be decided at the same moment: the second decision finds the Run as the first one left it.
    while (this.changing.has(id)) await this.changing.get(id);
    return this.changingAlone(id, refused, async () => {
      // A Run that has only just paused is still saving that, and goes on from it once it has.
      const live = this.live.get(id);
      if (live?.record.status === "paused") await live.done;
      const record = await this.get(id);
      if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
      const events = (record.pauses ?? []).flatMap((p) => event(p) ?? []);
      if (step === undefined && events.length > 1)
        throw new EngineError("step-required", `Run "${id}" waits at several Steps: say which one is meant`);
      const decision = step === undefined ? events[0] : events.find((e) => e.step === step);
      if (!decision) throw refused();
      if (record.status === "running") {
        const running = this.live.get(id);
        if (!running?.done) throw refused();
        running.emit({ ...decision, held: true });
        await this.deps.store.save(record);
        this.deps.changed?.();
        return { id, done: running.done };
      }
      const source = this.deps.source(record.trial?.repository);
      const entry = await source.workflow(record.workflowId);
      if (!entry?.valid || !entry.workflow) throw notRunnable(record.workflowId, entry);
      const saved = await this.checkpointer().getTuple({ configurable: { thread_id: id } });
      const underWay = saved?.checkpoint.channel_values["underWay"] as PathsUnderWay | null | undefined;
      const problems = whyNotResumable(entry.workflow, record.pauses ?? [], underWay);
      if (problems.length > 0)
        throw new EngineError(
          "workflow-changed",
          `This Run can't go on, because its Workflow was changed. ${problems.join(". ")}. Undo that change, then try again.`,
          problems,
        );
      await this.checkGit(entry.workflow);
      const shellPath = this.preflight(entry.workflow);
      record.models = resolveModels(entry.workflow, (await source.modelProfiles()).profiles, record.models);
      const host = await this.startHost(record, entry.workflow, source);
      // The event announcing what the Operator did sets the Run going again in its record.
      return this.drive(record, entry.workflow, host, shellPath, decision);
    });
  }

  /** Applies one change to a Run while no other is applied to it. */
  private async changingAlone<T>(id: string, refused: () => EngineError, change: () => Promise<T>): Promise<T> {
    if (this.changing.has(id)) throw refused();
    let over!: () => void;
    this.changing.set(id, new Promise<void>((resolve) => (over = resolve)));
    try {
      return await change();
    } finally {
      this.changing.delete(id);
      over();
    }
  }

  /** Applies one change to a finished Run, unless it is a Reference Run being graded: either would undo the other. */
  private async changingFinished<T>(id: string, change: () => Promise<T>): Promise<T> {
    const refused = () =>
      new EngineError("run-active", `Run "${id}" is being graded or changed: wait until that is over, then try again`);
    const live = this.live.get(id);
    // Its first grading goes on after it has ended, while it is still live.
    if (live && isWaitingToBeFrozen(live.record)) throw refused();
    return this.changingAlone(id, refused, change);
  }

  /**
   * Changes what marks a Run as a Reference Run, one change at a time and never while it is graded: a grade can take
   * minutes, and whichever was saved last would undo the other. `change` sets the record's `reference`, which is then
   * saved and announced; when it throws, nothing is.
   */
  changeReference<T>(id: string, change: (record: RunRecord) => Promise<T>): Promise<{ record: RunRecord; result: T }> {
    return this.changingFinished(id, async () => {
      const record = await this.get(id);
      if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
      const result = await change(record);
      await this.deps.store.save(record);
      this.deps.changed?.();
      return { record, result };
    });
  }

  /** Cancels a running or paused Run. A running Run's MCP servers are stopped; a paused Run's checkpoint is dropped. */
  async cancel(id: string): Promise<RunRecord> {
    const live = this.live.get(id);
    if (live?.done) {
      // The Run's lingering work says nothing once aborted, so what is under way ends first: the open questions, the
      // tool calls, then the Turns that hold them. A Run that is paused, and saving that, has nothing under way.
      live.questions.cancel();
      if (live.record.status === "running") {
        live.calls.cancel();
        for (const step of stepsInTurn(live.record.events)) live.emit({ type: "turn-ended", step });
      }
      live.abort.abort();
      const settled = await live.done;
      // A Run cancelled while it was saving its pause is paused when it settles: it is cancelled as a paused Run.
      if (settled.status !== "paused") return settled;
    }
    const record = await this.deps.store.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.status !== "paused") throw new EngineError("run-not-active", `Run "${id}" is not running or paused`);
    this.images.delete(id);
    record.finishedAt = new Date().toISOString();
    keepEvent(record, { type: "run-finished", status: "cancelled" });
    // Its work was committed when it paused. Of its Parallel Paths, those with nothing to keep go.
    if (record.branch)
      await keepPaths(this.deps.git, record as RunRecord & RunWorktree, { paused: false }).catch(() => {});
    await this.deps.store.save(record);
    await this.checkpointer().deleteThread(id);
    this.deps.changed?.();
    return record;
  }

  /** Resolves once no Run is in flight: every running Run has finished or paused, and its record is saved. */
  async idle(): Promise<void> {
    while (this.live.size > 0) await Promise.allSettled([...this.live.values()].map((l) => l.done));
  }

  /**
   * Fails every Run left "running" by a Telemachus that has since stopped: nothing will ever finish it, so it could be
   * neither cancelled nor deleted. Called once, before any Run is started. A Run another live process drives is left.
   */
  async recover(): Promise<void> {
    for (const record of await this.deps.store.list()) {
      if (record.status !== "running" || drivenElsewhere(record.pid)) continue;
      record.finishedAt = new Date().toISOString();
      keepEvent(record, {
        type: "run-finished",
        status: "failed",
        error: STOPPED_DURING_RUN,
        foundStopped: true,
      });
      // Whatever the Run had changed goes on its branch, as when a Run ends normally.
      if (record.branch && record.worktree && record.baseCommit)
        await this.commitAll(record as RunRecord & RunWorktree);
      await this.deps.store.save(record);
      // A Run that never checkpointed has nothing to drop, and the database says so by throwing.
      await this.checkpointer()
        .deleteThread(record.id)
        .catch(() => {});
    }
  }

  /** Commits what a Run that is over left, and what its Parallel Paths did. */
  private async commitAll(record: RunRecord & RunWorktree): Promise<void> {
    await this.deps.git.commitWork(record, `Run ${record.id}`).catch(() => {});
    await keepPaths(this.deps.git, record, { paused: false }).catch(() => {});
  }

  /** Releases the checkpoint database. Paused Runs stay paused on disk. */
  close(): void {
    this.saver?.close?.();
    this.saver = undefined;
  }

  async get(id: string): Promise<RunRecord | undefined> {
    return this.live.get(id)?.record ?? this.deps.store.get(id);
  }

  private async finishedRunWithBranch(id: string): Promise<RunRecord & RunWorktree> {
    const record = await this.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.status === "running") throw new EngineError("run-active", `Run "${id}" is still running`);
    if (record.discarded) throw new EngineError("run-discarded", `Run "${id}" was discarded`);
    if (!record.branch || !record.worktree || !record.baseCommit)
      throw new EngineError("run-discarded", `Run "${id}" has no branch`);
    return record as RunRecord & RunWorktree;
  }

  /** The unified diff of a finished Run's branch against the commit it started from. */
  async diff(id: string): Promise<string> {
    return this.deps.git.diff(await this.finishedRunWithBranch(id));
  }

  /**
   * The unified diff of a Parallel Path of a finished or paused Run, against the Run's work when the path started. The
   * path is named by its first Step, and is one of the record's `pathWorktrees`.
   */
  async pathDiff(id: string, first: string): Promise<string> {
    const { pathWorktrees = [] } = await this.finishedRunWithBranch(id);
    const path = pathWorktrees.find((p) => p.first === first);
    if (!path)
      throw new EngineError("unknown-parallel-path", `Run "${id}" keeps no changes of a Parallel Path "${first}"`);
    return this.deps.git.diff(path);
  }

  /** Removes a finished Run's worktree and branch, and those of its Parallel Paths. Nothing is merged. */
  discard(id: string): Promise<void> {
    return this.changingFinished(id, async () => {
      const record = await this.finishedRunWithBranch(id);
      // What is removed is noted even if the next can't be, so that discarding again goes on from there.
      await discardPaths(this.deps.git, record).finally(() => this.deps.store.save(record));
      await this.deps.git.discard(record);
      record.discarded = true;
      await this.deps.store.save(record);
      this.deps.changed?.();
    });
  }

  /**
   * Takes a finished Run out of history. Its branch is kept, so nothing the Operator has yet to merge is lost:
   * `discard` is what removes a branch. A worktree that can't be removed without losing changes is left in place.
   */
  delete(id: string): Promise<void> {
    return this.changingFinished(id, async () => {
      const record = await this.get(id);
      if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
      if (this.live.has(id) || !isFinished(record.status))
        throw new EngineError("run-active", `Run "${id}" is not finished: cancel it first`);
      if (!record.discarded && record.branch && record.worktree && record.baseCommit)
        for (const wt of [record as RunRecord & RunWorktree, ...(record.pathWorktrees ?? [])])
          await this.deps.git.removeWorktree(wt).catch(() => {});
      const deleteRecord = () => this.deps.store.delete(id);
      await (this.deps.deleting ? this.deps.deleting(id, deleteRecord) : deleteRecord());
      this.deps.changed?.();
    });
  }

  /** Forgets a finished Trial's Run record: its Measurement's summary keeps what was worth keeping of it. */
  async deleteTrial(id: string): Promise<void> {
    const record = await this.get(id);
    if (!record?.trial || this.live.has(id) || !isFinished(record.status)) return;
    // No `changed`: a Trial is no part of the Run list.
    await this.deps.store.delete(id);
  }

  /** Run history, newest first. Trials are not part of it: a Measurement keeps them. */
  async list(): Promise<RunRecord[]> {
    // A Run live when reading starts may pause or end, and leave the live Runs, before its saved record is read:
    // its live record, the newest, wins, whether it was live before reading the store or only after.
    const before = [...this.live.values()];
    const stored = await this.deps.store.list();
    const liveRecords = [...new Set([...before, ...this.live.values()])].map((l) => l.record);
    const ids = new Set(liveRecords.map((r) => r.id));
    return [...liveRecords, ...stored.filter((r) => !ids.has(r.id))]
      .filter((r) => !r.trial)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /** Replays the Run's events so far, then delivers new ones. Returns an unsubscribe function. */
  async subscribe(id: string, listener: Listener): Promise<() => void> {
    const live = this.live.get(id);
    if (live) {
      const replayed = [...live.record.events];
      for (const e of replayed) listener(e);
      // Already announced in the replay: the Run's status is the fold of its events, so it changes only with them.
      if (streamIsOver(live.record)) return () => {};
      live.listeners.add(listener);
      return () => live.listeners.delete(listener);
    }
    const record = await this.deps.store.get(id);
    for (const e of record?.events ?? []) listener(e);
    return () => {};
  }
}
