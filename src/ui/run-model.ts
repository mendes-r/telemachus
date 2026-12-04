import type { Measure, RunEvent } from "../engine/index.js";
import { isRejection, rejectedOutputs, stepVisits, type RejectedOutput, type StepVisit } from "../engine/attempts.js";
import { measurementsOf, subtract } from "../engine/measurements.js";
import { RUN_SCRIPT_TOOL } from "../engine/tool-names.js";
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
 * The status each visited Step shows. A Step that never produced Output is running, or, once the Run has finished, failed
 * or cancelled as the Run was. The Step a Run paused at waits for approval only if there is something to approve.
 */
function deriveStepStatus(
  visits: Visit[],
  finishedStatus: string | undefined,
  pausedStep: string | undefined,
  awaitingApproval: boolean,
): Record<string, StepStatus> {
  const status: Record<string, StepStatus> = {};
  for (const v of visits) {
    if (v.state === "done") status[v.id] = "succeeded";
    else if (finishedStatus === "failed") status[v.id] = "failed";
    else if (finishedStatus) status[v.id] = "cancelled";
    else status[v.id] = "running";
  }
  if (pausedStep) status[pausedStep] = awaitingApproval ? "waiting" : "paused";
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
  const visits = stepVisits(events).map((v): Visit => {
    let output: string | undefined;
    for (const e of v.events) {
      if (e.type === "step-output") output = e.output;
      // A rejected Output is no longer the Step's: it is being redone.
      else if (isRejection(e)) output = undefined;
    }
    const base = { id: v.step, visit: v.visit };
    if (output !== undefined) return { ...base, state: "done", output };
    return { ...base, state: finished || paused ? "stopped" : "active" };
  });

  return {
    events,
    phase: events.length === 0 ? "loading" : finished ? "finished" : paused ? "paused" : "live",
    status: finished ? finished.status : paused ? "paused" : "running",
    finished,
    paused,
    pending,
    visits,
    stepStatus: deriveStepStatus(visits, finished?.status, paused?.step, pending !== undefined),
  };
}

/** The Visit whose Output a finished Run ends with: the last one, if it produced any. Never an earlier Step's. */
export function finalVisit(model: RunModel): Visit | undefined {
  const last = model.visits.at(-1);
  return model.finished && last?.output !== undefined ? last : undefined;
}

/** How many Visits each visited Step has had. */
export function visitCounts(model: RunModel): Record<string, number> {
  return Object.fromEntries(model.visits.map((v) => [v.id, v.visit]));
}

/** One Tool call as the Run view shows it. */
export interface ToolCall {
  step: string;
  tool: string;
  /** What the Tool was given. For a Skill Script, the arguments passed to the script. */
  args: unknown;
  /** Set when the call asked for a Skill Script. */
  script?: { skill: string; name: string };
  output: string;
  /** How a process ended: its exit code, or what stopped it. Absent if no process ran. */
  exit?: string;
  refused: boolean;
}

function readToolCall({ step, tool, args, result, refused, exit }: Of<"tool-call">): ToolCall {
  const call: ToolCall = { step, tool, args, output: result, refused: refused === true };
  // The result of a process ends with the line saying how it ended, which is shown apart from its output.
  if (exit !== undefined && result.endsWith(exit)) {
    call.exit = exit;
    call.output = result.slice(0, -exit.length).replace(/\n$/, "");
  }
  if (tool !== RUN_SCRIPT_TOOL) return call;
  // The model chose these, so nothing about their shape is certain.
  const asked = (args ?? {}) as { skill?: unknown; script?: unknown; args?: unknown };
  call.script = { skill: String(asked.skill), name: String(asked.script) };
  call.args = asked.args ?? [];
  return call;
}

/** What the Run view's tables and lists show, for the whole Run or for one Step. */
export interface RunDetails {
  visits: Visit[];
  /** The model's text, in order. */
  activity: string;
  approvals: Of<"approval-decided">[];
  failedAttempts: Of<"attempt-failed">[];
  /** One entry per Step, summed over its Visits. */
  measured: { step: string; measure: Measure }[];
  /** The sum of `measured`. */
  total: Measure;
  scores: Of<"step-scored">[];
  skillsLoaded: Of<"skill-loaded">[];
  skillsRefused: Of<"skill-refused">[];
  toolCalls: ToolCall[];
  /** The earlier Attempts: each rejected Output and why. */
  rejected: RejectedOutput[];
  /** The model's text since the last rejection. */
  attemptActivity: string;
}

const ofType = <T extends RunEvent["type"]>(events: RunEvent[], type: T) =>
  events.filter((e): e is Of<T> => e.type === type);

const textOf = (events: RunEvent[]) =>
  ofType(events, "activity")
    .map((e) => e.text)
    .join("");

/** A Visit's own figures. */
function visitMeasure(visits: StepVisit[], at: StepVisit): Measure {
  const measure = measurementsOf(at.events).total;
  const earlier = visits.find((v) => v.step === at.step && v.visit === at.visit - 1);
  // An unannounced Visit carried on counting from the one before it.
  if (at.announced || !earlier || ofType(at.events, "step-measured").length === 0) return measure;
  const before = measurementsOf(earlier.events).total;
  return subtract(measure, before);
}

/** For the whole Run, for one Step, or for one Visit of a Step. */
export function runDetails(model: RunModel, step: string | null, visit?: number): RunDetails {
  const all = stepVisits(model.events);
  const at = all.find((v) => v.step === step && v.visit === visit);
  const shown = at ? at.events : step ? model.events.filter((e) => "step" in e && e.step === step) : model.events;
  const summed = measurementsOf(shown);
  const total = at ? visitMeasure(all, at) : summed.total;
  const steps = at && summed.steps[at.step] ? { [at.step]: total } : summed.steps;
  const lastRejection = shown.findLastIndex((e) => e.type === "attempt-failed" || isRejection(e));
  return {
    visits: step ? model.visits.filter((v) => v.id === step) : model.visits,
    activity: textOf(shown),
    approvals: ofType(shown, "approval-decided"),
    failedAttempts: ofType(shown, "attempt-failed"),
    measured: Object.entries(steps).map(([step, measure]) => ({ step, measure })),
    total,
    scores: ofType(shown, "step-scored"),
    skillsLoaded: ofType(shown, "skill-loaded"),
    skillsRefused: ofType(shown, "skill-refused"),
    toolCalls: ofType(shown, "tool-call").map(readToolCall),
    rejected: rejectedOutputs(model.events).filter(
      (r) => (!step || r.step === step) && (visit === undefined || r.visit === visit),
    ),
    attemptActivity: textOf(shown.slice(lastRejection + 1)),
  };
}

/** The events of a followed Run, across the reopening of its stream. */
export interface RunStream {
  runId: string;
  /** Which opening of the stream `arrived` belongs to. */
  key: string;
  arrived: RunEvent[];
  /** What to show. */
  events: RunEvent[];
}

export const noStream: RunStream = { runId: "", key: "", arrived: [], events: [] };

/**
 * Takes one event. A reopened stream replays the Run from the start, so what was already known is kept until the replay
 * has caught up with it: nothing on screen empties and refills after an Operator's action.
 */
export function replayStream(stream: RunStream, key: string, runId: string, event: RunEvent): RunStream {
  const arrived = stream.key === key ? [...stream.arrived, event] : [event];
  const known = stream.runId === runId ? stream.events : [];
  return { runId, key, arrived, events: arrived.length >= known.length ? arrived : known };
}
