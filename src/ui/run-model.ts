import type { Measure, RunEvent } from "../engine/index.js";
import { durationOf, measurementsOf, visitMeasurements } from "../engine/measurements.js";
import { runState, type DecidedPause, type RunPause, type StepStatus, type Visit } from "../engine/run-state.js";

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

export type { Visit };

/** A visit as it is named to the Operator. */
export const visitLabel = (v: { id: string; visit: number }) => (v.visit > 1 ? `${v.id} (visit ${v.visit})` : v.id);

/**
 * One thing the Run waits on the Operator for: a question to answer, an Output to approve, or a Step to resume. `key`
 * differs each time a Step waits.
 */
export type Wait = { key: string; step: string } & (
  | { kind: "question"; question: Of<"question-asked"> }
  /** `inPath`: in a Parallel Path, so that others may go on, or wait too. */
  | { kind: "pause"; pause: RunPause; inPath: boolean }
);

/** A Wait that the Operator ends by resuming its Step: a limit stopped it, or it ran out of attempts. */
export const resumable = (wait: Wait) =>
  wait.kind === "pause" && wait.pause.kind !== "approval" ? { ...wait, pause: wait.pause } : undefined;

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
  /**
   * What the Run waits on the Operator for, the longest wait first, one for each Step. Several when Parallel Paths wait,
   * and then also while another goes on. Empty once the Run has finished.
   */
  waits: Wait[];
  /** What the Operator decided that takes effect once no Parallel Path is running. */
  decided: DecidedPause[];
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

/** The Waits of a Run, oldest first. A Step that asked several questions at once waits for the first of them. */
function waitsOf(events: RunEvent[], pauses: RunPause[], asking: Of<"question-asked">[]): Wait[] {
  const waits: (Wait & { since: number })[] = [];
  for (const question of asking)
    if (!waits.some((w) => w.step === question.step))
      waits.push({
        key: `question:${question.questionId ?? question.askedAt}`,
        step: question.step,
        kind: "question",
        question,
        since: events.indexOf(question),
      });
  for (const pause of pauses) {
    const announced = events.filter((e) => e.type === "run-paused" && e.step === pause.step);
    const last = announced.at(-1) as Of<"run-paused">;
    waits.push({
      key: `${pause.kind}:${pause.step}:${announced.length}`,
      step: pause.step,
      kind: "pause",
      pause,
      inPath: !!last.othersGoOn,
      since: events.indexOf(last),
    });
  }
  return waits.sort((a, b) => a.since - b.since).map(({ since: _since, ...wait }) => wait);
}

export function reduceRun(events: RunEvent[]): RunModel {
  // Where the Run stands is the engine's own fold of the same events, so Run mode and the Run record always agree.
  const { status, pauses, decided, asking, answering, visits, stepStatus } = runState(events);
  const finished = events.find((e) => e.type === "run-finished");

  return {
    events,
    phase: events.length === 0 ? "loading" : finished ? "finished" : status === "paused" ? "paused" : "live",
    status,
    finished,
    waits: waitsOf(events, pauses, asking),
    decided,
    answering,
    visits,
    stepStatus,
  };
}

/** The Steps at work, or that ask something: while there is one, what was decided for another path waits. */
export const stepsGoingOn = ({ waits, stepStatus }: RunModel) =>
  Object.keys(stepStatus).filter(
    (step) => stepStatus[step] === "running" || waits.some((w) => w.step === step && w.kind === "question"),
  );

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
