import type { Measure, RunEvent } from "../engine/index.js";
import { ANSWERING_BY_DEFAULT } from "../engine/workflow-schema.js";
import type { StepStatus } from "./editor/canvas.js";

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

/** One visit to a Step: a Step reached again by a loop is a new visit. */
export interface Visit {
  id: string;
  visit: number;
  state: "active" | "stopped" | "done";
  output?: string;
  /** The Turn the Step's latest attempt is on, or ended on. */
  turn?: number;
}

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
  /** The pause the Run is waiting in. Never set once the Run has finished. */
  paused?: Of<"run-paused">;
  /** The Step Output awaiting the Operator, while paused. */
  pending?: Of<"approval-requested">;
  /** The question the Operator has yet to answer: a Step is waiting for it. Never set once the Run has finished. */
  question?: Of<"question-asked">;
  /** Whether the Operator is answering Operator Questions: the last switch in the events, on by default. */
  answering: boolean;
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
  askingStep: string | undefined,
): Record<string, StepStatus> {
  const status: Record<string, StepStatus> = {};
  for (const v of visits) {
    if (v.state === "done") status[v.id] = "succeeded";
    else if (finishedStatus === "failed") status[v.id] = "failed";
    else if (finishedStatus) status[v.id] = "not-started";
    else status[v.id] = "running";
  }
  if (pausedStep) status[pausedStep] = "waiting";
  if (askingStep) status[askingStep] = "waiting";
  return status;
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
  const finished = events.find((e) => e.type === "run-finished");
  // Paused now: the latest pause is not followed by a decision or a resume, and the Run has not been cancelled out of it.
  const lastPause = events.findLastIndex((e) => e.type === "run-paused");
  const lastPauseEvent = lastPause >= 0 ? events[lastPause] : undefined;
  const paused =
    !finished &&
    lastPauseEvent?.type === "run-paused" &&
    !events.slice(lastPause).some((e) => e.type === "approval-decided" || e.type === "run-resumed")
      ? lastPauseEvent
      : undefined;
  // An approval pause announces the Output and then the pause, one after the other. Any other pause (a Step out of
  // attempts) has nothing to approve, even if an earlier Step asked for approval.
  const beforePause = lastPause > 0 ? events[lastPause - 1] : undefined;
  const pending = paused && beforePause?.type === "approval-requested" ? beforePause : undefined;

  // The question waited on is the first one asked and not yet closed, found by id. A Run record saved before
  // questions had ids pairs them by order instead: its Nth answer closes its Nth question.
  const answered = events.filter((e) => e.type === "question-answered");
  const closedIds = new Set(answered.flatMap((e) => (e.questionId ? [e.questionId] : [])));
  const closedWithoutId = answered.filter((e) => !e.questionId).length;
  const asked = events.filter((e) => e.type === "question-asked");
  const open = [
    ...asked.filter((e) => !e.questionId).slice(closedWithoutId),
    ...asked.filter((e) => e.questionId && !closedIds.has(e.questionId)),
  ];
  const question = finished ? undefined : open[0];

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
    } else if (e.type === "approval-decided" && e.decision === "rejected") {
      // The rejected Output is not the Step's last word: it works again, or the Run ends there.
      const v = visits.findLast((x) => x.id === e.step);
      if (v) v.state = finished || paused ? "stopped" : "active";
    } else if (e.type === "turn") {
      // A Turn after the Step's Output means the Operator rejected it and the Step is at work again.
      const v = visits[visits.length - 1];
      if (v && v.id === e.step) Object.assign(v, { state: finished || paused ? "stopped" : "active", turn: e.turn });
    }
  }

  return {
    events,
    phase: events.length === 0 ? "loading" : finished ? "finished" : paused ? "paused" : "live",
    status: finished ? finished.status : paused ? "paused" : "running",
    finished,
    paused,
    pending,
    question,
    answering:
      events.findLast((e): e is Of<"answering-changed"> => e.type === "answering-changed")?.answering ??
      ANSWERING_BY_DEFAULT,
    visits,
    stepStatus: deriveStepStatus(visits, finished?.status, paused?.step, question?.step),
  };
}

/** What the Run view's tables and lists show, for the whole Run or for one Step. */
export interface RunDetails {
  visits: Visit[];
  /** The model's text, in order. */
  activity: string;
  approvals: Of<"approval-decided">[];
  /** The Operator Questions closed so far, with their answers. */
  questions: Of<"question-answered">[];
  failedAttempts: Of<"attempt-failed">[];
  measured: Of<"step-measured">[];
  /** The sum of `measured`. */
  total: Measure;
  skillsLoaded: Of<"skill-loaded">[];
}

const ofType = <T extends RunEvent["type"]>(events: RunEvent[], type: T) =>
  events.filter((e): e is Of<T> => e.type === type);

export function runDetails(model: RunModel, step: string | null): RunDetails {
  const shown = step ? model.events.filter((e) => "step" in e && e.step === step) : model.events;
  // A measurement taken at a resumable pause is part of the Step's next one.
  const measured = ofType(shown, "step-measured").filter(
    (e, i, all) => !e.partial || !all.slice(i + 1).some((later) => later.step === e.step),
  );
  const sum = (f: (m: Measure) => number) => measured.reduce((n, e) => n + f(e.measure), 0);
  return {
    visits: step ? model.visits.filter((v) => v.id === step) : model.visits,
    // Streamed pieces join as they are; where the next Step starts talking, a blank line keeps them apart.
    activity: ofType(shown, "activity")
      .map((e, i, all) => (i > 0 && all[i - 1]!.step !== e.step ? `\n\n${e.text}` : e.text))
      .join(""),
    approvals: ofType(shown, "approval-decided"),
    questions: ofType(shown, "question-answered"),
    failedAttempts: ofType(shown, "attempt-failed"),
    measured,
    total: {
      inputTokens: sum((m) => m.inputTokens),
      inheritedInputTokens: sum((m) => m.inheritedInputTokens ?? 0),
      ownInputTokens: sum((m) => m.ownInputTokens ?? m.inputTokens),
      outputTokens: sum((m) => m.outputTokens),
      costUsd: sum((m) => m.costUsd),
      estimatedCostUsd: sum((m) => m.estimatedCostUsd),
      latencyMs: sum((m) => m.latencyMs),
      attempts: sum((m) => m.attempts),
      turns: sum((m) => m.turns),
      credits: sum((m) => m.credits),
      questions: sum((m) => m.questions),
      waitedMs: sum((m) => m.waitedMs),
    },
    skillsLoaded: ofType(shown, "skill-loaded"),
  };
}
