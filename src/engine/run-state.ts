import { measurementsOf, type Measurements } from "./measurements.js";
import type { OperatorQuestion, RunEvent, RunRecord, RunStatus } from "./runs.js";
import { ANSWERING_BY_DEFAULT } from "./workflow-schema.js";

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

/** What a paused Run waits on the Operator for. */
export type RunPause =
  /** A Step's Output at an approval Guard. `to` is the Step approving leads to; absent in Runs saved before it was kept. */
  | { kind: "approval"; step: string; output: string; to?: string }
  /** A subscription limit stopped the Step; resuming runs it again. */
  | { kind: "limit"; step: string; reason: string; resetsAt?: string }
  /** The Step ran out of attempts; resuming gives it a fresh set. */
  | { kind: "exhausted"; step: string; reason: string };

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
  /** Why the Run failed, or why it is paused at a limit or out of attempts. */
  error?: string;
  /** Set when a Trial's Run failed through no doing of its Workflow: its Measurement retries it. */
  infrastructureFailure?: true;
  /** The pause the Run waits in. Never set unless `status` is "paused". */
  pause?: RunPause;
  outputs: Record<string, string>;
  measurements: Measurements;
  approvals: ApprovalRecord[];
  /** The Operator Questions closed so far, in order. */
  questions: OperatorQuestion[];
  /** The question a Step is waiting on the Operator for: the oldest one still open. Never set once the Run is over. */
  question?: Of<"question-asked">;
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
const to = (t: string | undefined) => (t !== undefined ? { to: t } : {});
const resets = (r: string | undefined) => (r !== undefined ? { resetsAt: r } : {});

export function runState(events: readonly RunEvent[]): RunState {
  let status: RunStatus = "running";
  let error: string | undefined;
  let infrastructureFailure: true | undefined;
  let pause: RunPause | undefined;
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
        status = "paused";
        pause = pauseOf(e, events[i - 1]);
        error = pause.kind === "approval" ? undefined : pause.reason;
        break;
      case "approval-decided": {
        if (e.decision === "rejected") {
          // The rejected Output is not the Step's last word: it works again, or the Run ends there.
          const v = visitOf(e.step);
          if (v) v.state = "active";
        }
        approvals.push({
          step: e.step,
          decision: e.decision,
          ...(e.comment !== undefined ? { comment: e.comment } : {}),
          at: e.at ?? "",
          ...(e.by ? { by: e.by } : {}),
        });
        // A decision sets the Run going again, like a resume.
        status = "running";
        pause = undefined;
        error = undefined;
        break;
      }
      case "run-resumed":
        status = "running";
        pause = undefined;
        error = undefined;
        break;
      case "run-finished":
        status = e.status;
        finishedStatus = e.status;
        pause = undefined;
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
  const over = status !== "running" && status !== "paused";
  // Whether a Step is at work is only known once the Run's end is: with the Run paused or over, it is stopped.
  if (streamIsOver({ status })) for (const v of visits) if (v.state === "active") v.state = "stopped";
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
  if (pause) stepStatus[pause.step] = "waiting";
  if (!over) for (const { step } of open) stepStatus[step] = "waiting";
  return {
    status,
    ...(error !== undefined ? { error } : {}),
    ...(infrastructureFailure ? { infrastructureFailure } : {}),
    ...(pause ? { pause } : {}),
    outputs,
    measurements: measurementsOf(events),
    approvals,
    questions,
    ...(!over && open[0] ? { question: open[0] } : {}),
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

/** Whether a Run's event stream has nothing more to send until the Operator acts: the Run is paused or finished. */
export const streamIsOver = (state: Pick<RunState, "status">) => state.status !== "running";

/** A Run waiting at an approval Guard, as the list of pending approvals names it. */
export interface PendingApproval {
  runId: string;
  workflowName: string;
  startedAt: string;
  step: string;
  output: string;
}

/** The Runs waiting at an approval Guard. */
export function pendingApprovals(
  runs: readonly {
    id: string;
    workflowName: string;
    startedAt: string;
    status: RunStatus;
    pendingApproval?: { step: string; output: string };
  }[],
): PendingApproval[] {
  return runs.flatMap((r) =>
    r.status === "paused" && r.pendingApproval
      ? [{ runId: r.id, workflowName: r.workflowName, startedAt: r.startedAt, ...r.pendingApproval }]
      : [],
  );
}
