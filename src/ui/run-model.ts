import type { Measure, RunEvent } from "../engine/index.js";
import { sumMeasures, visitMeasurements } from "../engine/measurements.js";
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

/** What has arrived of a Run's events. `replay` is what a reopened stream has sent while it is still catching up. */
export interface RunStream {
  key: string;
  events: RunEvent[];
  replay?: RunEvent[];
}

const isKept = (e: RunEvent) => e.type !== "reasoning";

/**
 * Adds one event of the stream `key`. A Run's stream is reopened after the Operator acts, and replays from the start:
 * what is shown stays until the replay has caught up with it, so the view never blanks.
 */
export function followStream(stream: RunStream | undefined, key: string, event: RunEvent): RunStream {
  const shown = stream?.events ?? [];
  const reopened = stream !== undefined && (stream.key !== key || stream.replay !== undefined);
  let before = reopened ? (stream.key === key ? stream.replay! : []) : shown;
  // Reasoning is only shown until something else happens, so it is not held on to after that.
  if (event.type !== "reasoning" || !event.text) before = before.filter(isKept);
  const events = [...before, event];
  return reopened && events.length < shown.filter(isKept).length
    ? { key, events: shown, replay: events }
    : { key, events };
}

export function reduceRun(events: RunEvent[]): RunModel {
  // Where the Run stands is the engine's own fold of the same events, so Run mode and the Run record always agree.
  const { status, pause, question, answering, visits, stepStatus } = runState(events);
  const finished = events.find((e) => e.type === "run-finished");
  const paused = !!pause;

  return {
    events,
    phase: events.length === 0 ? "loading" : finished ? "finished" : paused ? "paused" : "live",
    status,
    finished,
    ...(pause ? { pause } : {}),
    ...(question ? { question } : {}),
    answering,
    visits,
    stepStatus,
  };
}

/** What a Run measured, for the whole Run or for one Step. */
export interface RunDetails {
  /** One measurement per Visit. */
  measured: Of<"step-measured">[];
  /** The sum of `measured`. */
  total: Measure;
}

export function runDetails(model: RunModel, step: string | null): RunDetails {
  const shown = step ? model.events.filter((e) => "step" in e && e.step === step) : model.events;
  const measured = visitMeasurements(shown);
  return { measured, total: sumMeasures(measured.map((e) => e.measure)) };
}
