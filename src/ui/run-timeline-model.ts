import { visitStatus, type FeedSection } from "./run-feed.js";
import type { RunModel } from "./run-model.js";

/** A stretch of a visit: the Step at work, or waiting for the Operator. */
export interface TimelinePart {
  kind: "work" | "wait";
  start: number;
  /** Absent while it goes on. */
  end?: number;
}

/** One visit to a Step, with when it worked and when it waited. */
export interface TimelineVisit {
  /** The key of its section in the Run panel. */
  key: string;
  step: string;
  visit: number;
  status: FeedSection["status"];
  parts: TimelinePart[];
}

/** When everything in a Run happened, in ms since the epoch. */
export interface RunTimeline {
  start: number;
  /** When the Run finished. Absent while it goes on or waits. */
  end?: number;
  visits: TimelineVisit[];
}

/**
 * The Run's timeline, from its events alone. A Run works on one Step at a time, so its visits follow one another.
 * Nothing for a Run recorded before events had times.
 */
export function runTimeline(model: RunModel): RunTimeline | undefined {
  const [first] = model.events;
  if (first?.type !== "run-started" || !first.at) return undefined;
  const start = Date.parse(first.at);
  const visits: TimelineVisit[] = [];
  /** The Operator Questions the current visit waits on. */
  const open = new Set<string>();
  let end: number | undefined;

  const stop = (at: number) => {
    const part = visits.at(-1)?.parts.at(-1);
    if (part && part.end === undefined) part.end = at;
  };
  const go = (kind: TimelinePart["kind"], at: number) => {
    const parts = visits.at(-1)?.parts;
    const last = parts?.at(-1);
    if (!parts || (last?.kind === kind && last.end === undefined)) return;
    stop(at);
    parts.push({ kind, start: at });
  };

  let seen = 0;
  for (const e of model.events) {
    if (e.type === "step-started") {
      const visit = model.visits[seen++]!;
      if (!e.at) continue;
      const at = Date.parse(e.at);
      stop(at);
      open.clear();
      visits.push({
        key: `${visit.id}:${visit.visit}`,
        step: visit.id,
        visit: visit.visit,
        status: visitStatus(visit, model),
        parts: [{ kind: "work", start: at }],
      });
    } else if (e.type === "question-asked") {
      open.add(e.questionId ?? e.question);
      go("wait", Date.parse(e.askedAt));
    } else if (e.type === "question-answered") {
      // One that was never put to the Operator was not waited for.
      if (!open.delete(e.questionId ?? e.question) || open.size > 0) continue;
      const at = Date.parse(e.askedAt) + e.waitedMs;
      if (e.outcome === "cancelled") stop(at);
      else go("work", at);
    } else if (e.type === "step-output" && e.at) stop(Date.parse(e.at));
    else if (e.type === "run-paused" && e.at) go("wait", Date.parse(e.at));
    else if (e.type === "run-resumed" && e.at) go("work", Date.parse(e.at));
    else if (e.type === "approval-decided" && e.at) {
      if (e.decision === "rejected") go("work", Date.parse(e.at));
      else stop(Date.parse(e.at));
    } else if (e.type === "run-finished" && e.at) {
      end = Date.parse(e.at);
      stop(end);
    }
  }
  const newest = visits.at(-1);
  if (newest && (model.question ?? model.pause)?.step === newest.step) newest.status = "waiting";
  return { start, ...(end !== undefined ? { end } : {}), visits };
}

/** How long a part took, or has taken by `now`. */
export const partLength = (part: TimelinePart, now: number) => Math.max(0, (part.end ?? now) - part.start);

/** How long a visit worked, or waited, by `now`. */
export const visitLength = (visit: TimelineVisit, kind: TimelinePart["kind"], now: number) =>
  visit.parts.filter((p) => p.kind === kind).reduce((ms, p) => ms + partLength(p, now), 0);

/** The most of the time worked that one wait is drawn as. */
const LONGEST_WAIT = 1 / 3;

/**
 * The share of the timeline's height each part takes, by visit: as long as it took. A wait is cut short where it would
 * leave no room to tell the work apart, as an approval given the next morning would.
 */
export function partShares({ visits }: RunTimeline, now: number): number[][] {
  const worked = visits.reduce((ms, v) => ms + visitLength(v, "work", now), 0);
  const drawn = visits.map((v) =>
    v.parts.map((p) => (p.kind === "wait" ? Math.min(partLength(p, now), worked * LONGEST_WAIT) : partLength(p, now))),
  );
  const total = drawn.flat().reduce((a, b) => a + b, 0);
  return drawn.map((parts) => parts.map((ms) => (total > 0 ? ms / total : 0)));
}
