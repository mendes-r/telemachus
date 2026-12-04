import type { Measure, RunEvent } from "../engine/index.js";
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
  measured: Of<"step-measured">[];
  /** The sum of `measured`. */
  total: Measure;
  scores: Of<"step-scored">[];
  skillsLoaded: Of<"skill-loaded">[];
  toolCalls: ToolCall[];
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
    toolCalls: ofType(shown, "tool-call").map(readToolCall),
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
