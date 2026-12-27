import type { Measure, RunEvent } from "../engine/index.js";
import { durationOf, measurementsOf, visitMeasurements } from "../engine/measurements.js";
import { runState, type RunPause, type StepStatus, type Visit } from "../engine/run-state.js";

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

export type { Visit };

/** A visit as it is named to the Operator. */
export const visitLabel = (v: { id: string; visit: number }) => (v.visit > 1 ? `${v.id} (visit ${v.visit})` : v.id);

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
  /** The pause the Run is waiting in: an Output to approve, or a Step to resume. Never set once the Run has finished. */
  pause?: RunPause;
  /** The question the Operator has yet to answer: a Step is waiting for it. Never set once the Run has finished. */
  question?: Of<"question-asked">;
  /** Whether the Operator is answering Operator Questions: the last switch in the events, on by default. */
  answering: boolean;
  visits: Visit[];
  stepStatus: Record<string, StepStatus>;
}

/**
 * What has arrived of a Run's events, its reasoning too, which nothing else keeps. `replay` is what a reopened stream
 * has sent while it is still catching up.
 */
export interface RunStream {
  key: string;
  events: RunEvent[];
  replay?: RunEvent[];
}

const isKept = (e: RunEvent) => e.type !== "reasoning";

/** The events with one more. Reasoning that carries on the last event's joins it, as it arrives a few letters at a time. */
function withEvent(events: RunEvent[], event: RunEvent): RunEvent[] {
  const last = events.at(-1);
  return event.type === "reasoning" && last?.type === "reasoning" && last.step === event.step && last.text && event.text
    ? [...events.slice(0, -1), { ...event, text: last.text + event.text }]
    : [...events, event];
}

/** The replayed events with the reasoning already shown put back, each after as many kept events as it followed before. */
function withReasoning(replay: RunEvent[], shown: RunEvent[]): RunEvent[] {
  let next = 0;
  const caughtUp = shown.flatMap((e) => (isKept(e) ? replay.slice(next, ++next) : [e]));
  return [...caughtUp, ...replay.slice(next)];
}

/**
 * Adds one event of the stream `key`. A Run's stream is reopened after the Operator acts, and replays from the start,
 * without reasoning: what is shown stays until the replay has caught up with it, so the view never blanks.
 */
export function followStream(stream: RunStream | undefined, key: string, event: RunEvent): RunStream {
  if (!stream || (stream.key === key && !stream.replay)) return { key, events: withEvent(stream?.events ?? [], event) };
  const { events: shown } = stream;
  const replay = [...(stream.key === key ? stream.replay! : []), event];
  // Reasoning is never replayed, so it says that the replay is over.
  return isKept(event) && replay.length < shown.filter(isKept).length
    ? { key, events: shown, replay }
    : { key, events: withReasoning(replay, shown) };
}

export function reduceRun(events: RunEvent[]): RunModel {
  // Where the Run stands is the engine's own fold of the same events, so Run mode and the Run record always agree.
  const { status, pauses, question, answering, visits, stepStatus } = runState(events);
  const finished = events.find((e) => e.type === "run-finished");
  // One at a time, and only once no Parallel Path is running.
  const pause = status === "paused" ? pauses[0] : undefined;

  return {
    events,
    phase: events.length === 0 ? "loading" : finished ? "finished" : pause ? "paused" : "live",
    status,
    finished,
    ...(pause ? { pause } : {}),
    ...(question ? { question } : {}),
    answering,
    visits,
    stepStatus,
  };
}

/** What the Run waits on from the Operator, as a key that differs each time it waits. Null while it waits on nothing. */
export function waitingOn({ events, question, pause }: RunModel): string | null {
  if (question) return `question:${question.questionId ?? question.askedAt}`;
  return pause ? `${pause.kind}:${pause.step}:${events.findLastIndex((e) => e.type === "run-paused")}` : null;
}

/** What a Run measured, for the whole Run or for one Step. */
export interface RunDetails {
  /** One measurement per Visit. */
  measured: Of<"step-measured">[];
  /** The sum of `measured`. */
  total: Measure;
  /** How long the Run, or the Step, worked: time in which Steps overlapped counts once. */
  durationMs: number;
}

export function runDetails(model: RunModel, step: string | null): RunDetails {
  const shown = step ? model.events.filter((e) => "step" in e && e.step === step) : model.events;
  const measurements = measurementsOf(shown);
  return {
    measured: visitMeasurements(shown),
    total: measurements.total,
    durationMs: durationOf(measurements),
  };
}
