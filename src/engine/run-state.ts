import { measurementsOf, type Measurements } from "./measurements.js";
import type { OperatorQuestion, RunEvent, RunRecord, RunStatus } from "./runs.js";
import { ANSWERING_BY_DEFAULT } from "./workflow-schema.js";

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

/** What a Run waits on the Operator for. A Step waits for one thing at a time, so the Step says which is meant. */
export type RunPause =
  /** A Step's Output at an approval Guard. `to` are the Steps approving leads to; absent in Runs saved before it was kept. */
  | { kind: "approval"; step: string; output: string; to?: string[] }
  /** A subscription limit stopped the Step; resuming runs it again. */
  | { kind: "limit"; step: string; reason: string; resetsAt?: string }
  /** The Step ran out of attempts; resuming gives it a fresh set. */
  | { kind: "exhausted"; step: string; reason: string };

/** A pause the Operator decided while another Parallel Path was running. `at` is when. */
export type DecidedPause = RunPause & { decision: "approved" | "rejected" | "resumed"; comment?: string; at?: string };

/**
 * The Steps that wait: for the Operator, by `waits`, or for a decision of theirs to take effect that has the Step run
 * again. One whose Output was approved is done.
 */
export const waitingSteps = (waits: readonly { step: string }[], decided: readonly DecidedPause[]): Set<string> =>
  new Set([...waits, ...decided.filter((d) => d.decision !== "approved")].map((w) => w.step));

/** The Operator's decision at an approval Guard. */
export interface ApprovalRecord {
  step: string;
  decision: "approved" | "rejected";
  comment?: string;
  at: string;
  /** Set when a Measurement approved a Trial's Guard: no Operator decided it. */
  /** Stored in Run logs; the name predates the rename of "Benchmark Run" to Measurement. */
  by?: "benchmark-run";
}

/** One visit to a Step: a Step reached again by a loop is a new visit. */
export interface Visit {
  id: string;
  visit: number;
  state: "active" | "stopped" | "done";
  output?: string;
  /** The Turn the Step's latest attempt is on, or ended on. */
  turn?: number;
  /** The Run failed in it. Of the visits that were going on then in other Parallel Paths, which were stopped, it is not set. */
  failed?: true;
}

/** What a Step shows on the graph of a Run. */
export type StepStatus = "not-started" | "running" | "waiting" | "succeeded" | "failed";

/**
 * Where a Run stands, worked out from its events alone: the engine keeps its Run record by it, and Run mode shows it.
 * The same events always give the same state, however and whenever they arrive.
 */
export interface RunState {
  status: RunStatus;
  /** Why the Run failed, or why it is paused at a limit or out of attempts: the longest such wait, if several. */
  error?: string;
  /** Set when a Trial's Run failed through no doing of its Workflow: its Measurement retries it. */
  infrastructureFailure?: true;
  /**
   * What the Run waits on the Operator for, the longest wait first. Several when Parallel Paths wait. While the Run is
   * running, those of paths that wait as another goes on. Empty once it is over.
   */
  pauses: RunPause[];
  /** The decisions that take effect once no Parallel Path is running, in the order they were made. */
  decided: DecidedPause[];
  outputs: Record<string, string>;
  measurements: Measurements;
  approvals: ApprovalRecord[];
  /** The Operator Questions closed so far, in order. */
  questions: OperatorQuestion[];
  /** The questions Steps are waiting on the Operator for, the oldest first. Empty once the Run is over. */
  asking: Of<"question-asked">[];
  /** Whether the Operator is answering Operator Questions: the last switch in the events, on by default. */
  answering: boolean;
  /** The OpenTelemetry span of each Step's last attempt, by Step id. */
  stepSpans: Record<string, string>;
  /** The path taken: one entry per visit, so a Step reached again by a loop appears again. */
  visits: Visit[];
  /**
   * The status each visited Step shows on the graph. A Step that never produced Output is running, waiting at its
   * approval or question, or, once the Run has finished, failed only if it is what failed the Run. One that a cancelled
   * Run, or a failure in another Parallel Path, stopped counts as not started.
   */
  stepStatus: Record<string, StepStatus>;
}

/**
 * The pause a `run-paused` event announces. A Run saved before pauses had a kind announced an approval as an
 * `approval-requested` just before its `run-paused`, and any other pause as `resumable`.
 */
function pauseOf(e: Of<"run-paused">, before: RunEvent | undefined): RunPause {
  if (e.kind === "approval") return { kind: "approval", step: e.step, output: e.output ?? "", ...to(e.to) };
  if (e.kind === "limit") return { kind: "limit", step: e.step, reason: e.reason, ...resets(e.resetsAt) };
  if (e.kind === "exhausted") return { kind: "exhausted", step: e.step, reason: e.reason };
  if (before?.type === "approval-requested") return { kind: "approval", step: e.step, output: before.output };
  return e.resetsAt
    ? { kind: "limit", step: e.step, reason: e.reason, resetsAt: e.resetsAt }
    : { kind: "exhausted", step: e.step, reason: e.reason };
}
const to = (t: string | string[] | undefined) => (t !== undefined ? { to: [t].flat() } : {});
const resets = (r: string | undefined) => (r !== undefined ? { resetsAt: r } : {});

export function runState(events: readonly RunEvent[]): RunState {
  // Not narrowed to its first value: it is set where the events are gone through.
  let status = "running" as RunStatus;
  let error: string | undefined;
  let infrastructureFailure: true | undefined;
  let pauses: RunPause[] = [];
  let decided: DecidedPause[] = [];
  let answering = ANSWERING_BY_DEFAULT;
  const outputs: Record<string, string> = {};
  const approvals: ApprovalRecord[] = [];
  const questions: OperatorQuestion[] = [];
  const stepSpans: Record<string, string> = {};
  const asked: Of<"question-asked">[] = [];
  const visits: Visit[] = [];
  /** The Step's latest visit: Steps in Parallel Paths take turns in the events, so it need not be the Run's latest. */
  const visitOf = (step: string) => visits.findLast((v) => v.id === step);
  /** The visits that a failure ended, and whether it was their own. */
  const ended = new Map<Visit, "failed" | "stopped">();
  const seen: Record<string, number> = {};
  /** The Operator decided a Step's pause: the Run goes on, or was going on and takes it up later. */
  const decide = (e: Of<"approval-decided"> | Of<"run-resumed">, decision: DecidedPause["decision"]) => {
    const pause = pauses.find((p) => p.step === e.step);
    pauses = pauses.filter((p) => p !== pause);
    if (!e.held) status = "running";
    else if (pause)
      decided.push({
        ...pause,
        decision,
        ...("comment" in e && e.comment !== undefined ? { comment: e.comment } : {}),
        ...(e.at !== undefined ? { at: e.at } : {}),
      });
  };
  /** The rejected Output is not the Step's last word: it works again, or the Run ends there. */
  const reopen = (step: string) => {
    const v = visitOf(step);
    if (v) v.state = "active";
  };
  let finishedStatus: RunStatus | undefined;
  events.forEach((e, i) => {
    switch (e.type) {
      case "step-started":
        seen[e.step] = (seen[e.step] ?? 0) + 1;
        visits.push({ id: e.step, visit: seen[e.step], state: "active" });
        break;
      case "turn": {
        // A Turn after the Step's Output means the Operator rejected it and the Step is at work again.
        const v = visitOf(e.step);
        if (v) Object.assign(v, { state: "active", turn: e.turn });
        break;
      }
      case "run-paused":
        pauses.push(pauseOf(e, events[i - 1]));
        if (!e.othersGoOn) status = "paused";
        break;
      case "paths-stopped":
        status = "paused";
        break;
      case "approval-decided": {
        if (e.decision === "rejected" && !e.held) reopen(e.step);
        decide(e, e.decision);
        approvals.push({
          step: e.step,
          decision: e.decision,
          ...(e.comment !== undefined ? { comment: e.comment } : {}),
          at: e.at ?? "",
          ...(e.by ? { by: e.by } : {}),
        });
        break;
      }
      case "run-resumed":
        decide(e, "resumed");
        break;
      case "decision-applied":
        if (decided.some((d) => d.step === e.step && d.decision === "rejected")) reopen(e.step);
        decided = decided.filter((d) => d.step !== e.step);
        break;
      case "run-finished":
        status = e.status;
        finishedStatus = e.status;
        pauses = [];
        decided = [];
        error = e.error;
        infrastructureFailure = e.infrastructureFailure;
        break;
      case "step-output": {
        outputs[e.step] = e.output;
        const v = visitOf(e.step);
        if (v) Object.assign(v, { state: "done", output: e.output });
        break;
      }
      case "step-measured": {
        if (e.spanId) stepSpans[e.step] = e.spanId;
        const v = visitOf(e.step);
        if (v && (e.failed || e.stopped)) ended.set(v, e.failed ? "failed" : "stopped");
        break;
      }
      case "answering-changed":
        answering = e.answering;
        break;
      case "question-asked":
        asked.push(e);
        break;
      case "question-answered": {
        const { type: _type, ...question } = e;
        questions.push(question);
        break;
      }
    }
  });
  // The question waited on is the first one asked and not yet closed, found by id. A Run saved before questions had
  // ids pairs them by order instead: its Nth answer closes its Nth question.
  const closedIds = new Set(questions.flatMap((q) => (q.questionId ? [q.questionId] : [])));
  const closedWithoutId = questions.filter((q) => !q.questionId).length;
  const open = [
    ...asked.filter((e) => !e.questionId).slice(closedWithoutId),
    ...asked.filter((e) => e.questionId && !closedIds.has(e.questionId)),
  ];
  const over = isFinished(status);
  const paused = status === "paused";
  if (paused) error = pauses.flatMap((p) => (p.kind === "approval" ? [] : [p.reason]))[0];
  /** Steps that do nothing until the Operator decides, or until what they decided takes effect. */
  const waiting = waitingSteps(pauses, decided);
  // Whether a Step is at work is only known once the Run's end is: with the Run paused or over, it is stopped.
  for (const v of visits)
    if (v.state === "active" && (streamIsOver({ status }) || waiting.has(v.id))) v.state = "stopped";
  // Which visit failed the Run is said only where a Step did: otherwise it is whichever was at work.
  if (finishedStatus === "failed")
    for (const v of visits)
      if (v.state === "stopped" && (ended.size === 0 || ended.get(v) === "failed")) v.failed = true;
  const stepStatus: Record<string, StepStatus> = {};
  for (const v of visits) {
    if (v.state === "done") stepStatus[v.id] = "succeeded";
    else if (v.failed) stepStatus[v.id] = "failed";
    else if (finishedStatus) stepStatus[v.id] = "not-started";
    else stepStatus[v.id] = "running";
  }
  for (const step of waiting) stepStatus[step] = "waiting";
  if (!over) for (const { step } of open) stepStatus[step] = "waiting";
  return {
    status,
    ...(error !== undefined ? { error } : {}),
    ...(infrastructureFailure ? { infrastructureFailure } : {}),
    pauses,
    decided,
    outputs,
    measurements: measurementsOf(events),
    approvals,
    questions,
    asking: over ? [] : open,
    answering,
    stepSpans,
    visits,
    stepStatus,
  };
}

/** A Run that has finished, failed or been cancelled: nothing more will happen to it. */
export const isFinished = (status: RunStatus) => status !== "running" && status !== "paused";

/** Whether a Reference Run is over in a way that can be frozen, and the Designer has yet to freeze or discard it. */
export const isWaitingToBeFrozen = ({ status, reference }: Pick<RunRecord, "status" | "reference">) =>
  reference?.state === "waiting" && (status === "succeeded" || status === "failed");

/** Whether an event may leave the Run paused or finished: what its stream then says no more after. */
export const mayEndStream = (e: RunEvent) =>
  e.type === "run-finished" || e.type === "paths-stopped" || (e.type === "run-paused" && !e.othersGoOn);

/** Whether a Run's event stream has nothing more to send until the Operator acts: the Run is paused or finished. */
export const streamIsOver = (state: Pick<RunState, "status">) => state.status !== "running";

/** An approval a Run waits for, as the list of pending approvals names it: its Run and its Step say which it is. */
export interface PendingApproval {
  runId: string;
  workflowName: string;
  startedAt: string;
  step: string;
  output: string;
  /** The Steps approving leads to; absent in Runs saved before it was kept. */
  to?: string[];
}

/** The approvals that Runs wait for, by Run. */
export function pendingApprovals(
  runs: readonly Pick<RunRecord, "id" | "workflowName" | "startedAt" | "status" | "pauses">[],
): PendingApproval[] {
  return runs.flatMap(({ id, workflowName, startedAt, status, pauses = [] }) =>
    pauses.flatMap((p) => {
      if (isFinished(status) || p.kind !== "approval") return [];
      const { kind: _kind, ...approval } = p;
      return [{ runId: id, workflowName, startedAt, ...approval }];
    }),
  );
}
