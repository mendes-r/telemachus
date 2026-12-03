import type { Measure, RunEvent, WorkflowEntry } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";
import type { StepStatus } from "./editor/canvas.js";

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

/** One visit to a Step: a Step reached again by a loop is a new visit. */
export interface Visit {
  id: string;
  visit: number;
  state: "active" | "stopped" | "done";
  output?: string;
}

/**
 * Everything the Run view shows about a Run, derived from its events alone. The event stream replays on connect,
 * so the same events always give the same model, whenever and however often they arrive.
 */
export interface RunModel {
  events: RunEvent[];
  /** `loading` until the first event arrives. */
  phase: "loading" | "live" | "paused" | "finished";
  /** The Run's status as the Operator reads it. */
  status: string;
  finished?: Of<"run-finished">;
  /** The pause the Run is waiting in. Never set once the Run has finished. */
  paused?: Of<"run-paused">;
  /** The Step Output awaiting the Operator, while paused. */
  pending?: Of<"approval-requested">;
  visits: Visit[];
  stepStatus: Record<string, StepStatus>;
}

/**
 * The status each visited Step shows on the graph. A Step that never produced Output is running, waiting at its approval,
 * or, once the Run has finished, failed only if the Run itself failed. A cancelled Run stopped it, so it counts as not started.
 */
function deriveStepStatus(
  visits: Visit[],
  finishedStatus: string | undefined,
  pausedStep: string | undefined,
): Record<string, StepStatus> {
  const status: Record<string, StepStatus> = {};
  for (const v of visits) {
    if (v.state === "done") status[v.id] = "succeeded";
    else if (finishedStatus === "failed") status[v.id] = "failed";
    else if (finishedStatus) status[v.id] = "not-started";
    else status[v.id] = "running";
  }
  if (pausedStep) status[pausedStep] = "waiting";
  return status;
}

export function reduceRun(events: RunEvent[]): RunModel {
  const finished = events.find((e) => e.type === "run-finished");
  // Paused now: the latest pause is not followed by a decision, and the Run has not been cancelled out of it.
  const lastPause = events.findLastIndex((e) => e.type === "run-paused");
  const lastPauseEvent = lastPause >= 0 ? events[lastPause] : undefined;
  const paused =
    !finished &&
    lastPauseEvent?.type === "run-paused" &&
    !events.slice(lastPause).some((e) => e.type === "approval-decided")
      ? lastPauseEvent
      : undefined;
  // An approval pause announces the Output and then the pause, one after the other. Any other pause (a Step out of
  // attempts) has nothing to approve, even if an earlier Step asked for approval.
  const beforePause = lastPause > 0 ? events[lastPause - 1] : undefined;
  const pending = paused && beforePause?.type === "approval-requested" ? beforePause : undefined;

  // The path taken: one entry per visit, so a Step reached again by a loop appears again.
  const visits: Visit[] = [];
  const seen: Record<string, number> = {};
  for (const e of events) {
    if (e.type === "step-started") {
      seen[e.step] = (seen[e.step] ?? 0) + 1;
      visits.push({ id: e.step, visit: seen[e.step], state: finished || paused ? "stopped" : "active" });
    } else if (e.type === "step-output") {
      const v = visits[visits.length - 1];
      if (v && v.id === e.step) Object.assign(v, { state: "done", output: e.output });
    }
  }

  return {
    events,
    phase: events.length === 0 ? "loading" : finished ? "finished" : paused ? "paused" : "live",
    status: finished ? finished.status : paused ? "paused" : "running",
    finished,
    paused,
    pending,
    visits,
    stepStatus: deriveStepStatus(visits, finished?.status, paused?.step),
  };
}

/** What the Run view's tables and lists show, for the whole Run or for one Step. */
export interface RunDetails {
  visits: Visit[];
  /** The model's text, in order. */
  activity: string;
  approvals: Of<"approval-decided">[];
  failedAttempts: Of<"attempt-failed">[];
  measured: Of<"step-measured">[];
  /** The sum of `measured`. */
  total: Measure;
  scores: Of<"step-scored">[];
  skillsLoaded: Of<"skill-loaded">[];
}

const ofType = <T extends RunEvent["type"]>(events: RunEvent[], type: T) =>
  events.filter((e): e is Of<T> => e.type === type);

export function runDetails(model: RunModel, step: string | null): RunDetails {
  const shown = step ? model.events.filter((e) => "step" in e && e.step === step) : model.events;
  const measured = ofType(shown, "step-measured");
  const sum = (f: (m: Measure) => number) => measured.reduce((n, e) => n + f(e.measure), 0);
  return {
    visits: step ? model.visits.filter((v) => v.id === step) : model.visits,
    activity: ofType(shown, "activity")
      .map((e) => e.text)
      .join(""),
    approvals: ofType(shown, "approval-decided"),
    failedAttempts: ofType(shown, "attempt-failed"),
    measured,
    total: {
      inputTokens: sum((m) => m.inputTokens),
      outputTokens: sum((m) => m.outputTokens),
      costUsd: sum((m) => m.costUsd),
      latencyMs: sum((m) => m.latencyMs),
      attempts: sum((m) => m.attempts),
    },
    scores: ofType(shown, "step-scored"),
    skillsLoaded: ofType(shown, "skill-loaded"),
  };
}

/**
 * The Workflow a Run was started from, as it is now in the Workspace; null if it has been deleted. Matched by id: two
 * Workflows can share a name, and a renamed one is still the same Workflow.
 */
export function findRunWorkflow(entries: WorkflowEntry[], run: { workflowId: string }): Workflow | null {
  return entries.find((e) => e.id === run.workflowId)?.workflow ?? null;
}
