import { measurementsOf, type Measurements } from "./measurements.js";
import type { OperatorQuestion, RunEvent, RunStatus } from "./runs.js";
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
}

/**
 * Where a Run stands, worked out from its events alone: the engine keeps its Run record by it, and Run mode shows it.
 * The same events always give the same state, however and whenever they arrive.
 */
export interface RunState {
  status: RunStatus;
  /** Why the Run failed, or why it is paused at a limit or out of attempts. */
  error?: string;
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
  let pause: RunPause | undefined;
  let answering = ANSWERING_BY_DEFAULT;
  const outputs: Record<string, string> = {};
  const approvals: ApprovalRecord[] = [];
  const questions: OperatorQuestion[] = [];
  const stepSpans: Record<string, string> = {};
  const asked: Of<"question-asked">[] = [];
  events.forEach((e, i) => {
    switch (e.type) {
      case "run-paused":
        status = "paused";
        pause = pauseOf(e, events[i - 1]);
        error = pause.kind === "approval" ? undefined : pause.reason;
        break;
      case "approval-decided":
        approvals.push({
          step: e.step,
          decision: e.decision,
          ...(e.comment !== undefined ? { comment: e.comment } : {}),
          at: e.at ?? "",
        });
      // falls through: a decision sets the Run going again, like a resume
      case "run-resumed":
        status = "running";
        pause = undefined;
        error = undefined;
        break;
      case "run-finished":
        status = e.status;
        pause = undefined;
        error = e.error;
        break;
      case "step-output":
        outputs[e.step] = e.output;
        break;
      case "step-measured":
        if (e.spanId) stepSpans[e.step] = e.spanId;
        break;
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
  return {
    status,
    ...(error !== undefined ? { error } : {}),
    ...(pause ? { pause } : {}),
    outputs,
    measurements: measurementsOf(events),
    approvals,
    questions,
    ...(!over && open[0] ? { question: open[0] } : {}),
    answering,
    stepSpans,
  };
}

/** A Run that has finished, failed or been cancelled: nothing more will happen to it. */
export const isFinished = (status: RunStatus) => status !== "running" && status !== "paused";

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
