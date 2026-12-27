import { waitingSteps } from "../engine/run-state.js";
import { visitStatus, type FeedSection } from "./run-feed.js";
import type { RunModel } from "./run-model.js";

/** A stretch of a visit: the Step at work, waiting for the Operator, or decided and waiting for other Parallel Paths. */
export interface TimelinePart {
  kind: "work" | "wait" | "held";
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
 * The Run's timeline, from its events alone. Visits follow one another, but for those in Parallel Paths, which overlap.
 * Nothing for a Run recorded before events had times.
 */
export function runTimeline(model: RunModel): RunTimeline | undefined {
  const [first] = model.events;
  if (first?.type !== "run-started" || !first.at) return undefined;
  const start = Date.parse(first.at);
  const visits: TimelineVisit[] = [];
  /** Each Step's latest visit. */
  const latest = new Map<string, TimelineVisit>();
  /** The Operator Questions each Step waits on. */
  const open = new Map<string, Set<string>>();
  /** Visits known to be over. In an older record not when, so the next visit's start ends them. */
  const over = new Set<TimelineVisit>();
  /** What was decided about each Step while another Parallel Path was running. */
  const held = new Map<string, "approved" | "rejected" | "resumed">();
  let end: number | undefined;

  const stop = (visit: TimelineVisit | undefined, at: number) => {
    const part = visit?.parts.at(-1);
    if (part && part.end === undefined) part.end = at;
  };
  const go = (visit: TimelineVisit | undefined, kind: TimelinePart["kind"], at: number) => {
    const last = visit?.parts.at(-1);
    if (!visit || (last?.kind === kind && last.end === undefined)) return;
    stop(visit, at);
    visit.parts.push({ kind, start: at });
  };

  let seen = 0;
  for (const e of model.events) {
    const visit = "step" in e ? latest.get(e.step) : undefined;
    const at = "at" in e && e.at ? Date.parse(e.at) : undefined;
    if (e.type === "step-started") {
      const { id, visit: nth, ...state } = model.visits[seen++]!;
      if (at === undefined) continue;
      for (const earlier of over) stop(earlier, at);
      open.delete(e.step);
      const next: TimelineVisit = {
        key: `${id}:${nth}`,
        step: id,
        visit: nth,
        status: visitStatus({ id, visit: nth, ...state }),
        parts: [{ kind: "work", start: at }],
      };
      visits.push(next);
      latest.set(e.step, next);
    } else if (e.type === "question-asked") {
      open.set(e.step, (open.get(e.step) ?? new Set()).add(e.questionId ?? e.question));
      go(visit, "wait", Date.parse(e.askedAt));
    } else if (e.type === "question-answered") {
      const asked = open.get(e.step);
      // One that was never put to the Operator was not waited for.
      if (!asked?.delete(e.questionId ?? e.question) || asked.size > 0) continue;
      const closed = Date.parse(e.askedAt) + e.waitedMs;
      if (e.outcome === "cancelled") stop(visit, closed);
      else go(visit, "work", closed);
    } else if (e.type === "step-output") {
      if (visit) over.add(visit);
      if (at !== undefined) stop(visit, at);
    } else if (e.type === "run-paused") {
      if (visit) over.delete(visit);
      if (at !== undefined) go(visit, "wait", at);
    } else if (e.type === "run-resumed") {
      if (e.held) held.set(e.step, "resumed");
      if (at !== undefined) go(visit, e.held ? "held" : "work", at);
    } else if (e.type === "approval-decided") {
      if (visit && e.decision === "approved" && !e.held) over.add(visit);
      if (e.held) held.set(e.step, e.decision);
      if (at === undefined) continue;
      if (e.held) go(visit, "held", at);
      else if (e.decision === "rejected") go(visit, "work", at);
      else stop(visit, at);
    } else if (e.type === "decision-applied") {
      // An Output that was approved has nothing more to do.
      if (at === undefined) continue;
      if (held.get(e.step) === "approved") stop(visit, at);
      else go(visit, "work", at);
    } else if (e.type === "run-finished" && at !== undefined) {
      end = at;
      for (const v of visits) stop(v, end);
    }
  }
  for (const step of waitingSteps(model.waits, model.decided)) {
    const visit = latest.get(step);
    if (visit) visit.status = "waiting";
  }
  return { start, ...(end !== undefined ? { end } : {}), visits };
}

/** How long a part took, or has taken by `now`. */
export const partLength = (part: TimelinePart, now: number) => Math.max(0, (part.end ?? now) - part.start);

/** How long a visit worked, or waited, by `now`. */
export const visitLength = (visit: TimelineVisit, kind: TimelinePart["kind"], now: number) =>
  visit.parts.filter((p) => p.kind === kind).reduce((ms, p) => ms + partLength(p, now), 0);

/** A part of a visit and where it is drawn: from row `from` up to row `to`, counted from 0. */
export interface PlacedPart {
  part: TimelinePart;
  from: number;
  to: number;
}

/** Visits drawn together: one alone, or several that overlap, side by side. */
export interface TimelineGroup {
  /** The share of the timeline's height each row takes. A row is a stretch in which nothing starts or stops. */
  rows: number[];
  visits: { visit: TimelineVisit; column: number; parts: PlacedPart[] }[];
  /** How many stand side by side. */
  columns: number;
}

/** The most of the time worked that one wait is drawn as. */
const LONGEST_WAIT = 1 / 3;

/** The visits in groups that follow one another: each overlaps another of its group, and none of any other. */
function overlapping(visits: TimelineVisit[]): TimelineVisit[][] {
  const groups: { visits: TimelineVisit[]; end: number }[] = [];
  for (const visit of visits) {
    const last = groups.at(-1);
    const end = Math.max(...visit.parts.map((p) => p.end ?? Infinity));
    if (last && visit.parts[0]!.start < last.end) {
      last.visits.push(visit);
      last.end = Math.max(last.end, end);
    } else groups.push({ visits: [visit], end });
  }
  return groups.map((g) => g.visits);
}

/**
 * How the timeline is drawn: as tall as things took. A stretch in which every Step waited is cut short where it would
 * leave no room to tell the work apart, as an approval given the next morning would.
 */
export function timelineGroups({ visits }: RunTimeline, time: number): TimelineGroup[] {
  // The clock on the page ticks, so something may have started since.
  const now = Math.max(time, ...visits.flatMap((v) => v.parts.map((p) => p.start)));
  const measured = overlapping(visits).map((group) => {
    const parts = group.flatMap((v) => v.parts);
    // Alone, each part has a row, also one that took no time.
    if (group.length === 1)
      return {
        rows: parts.map((p) => ({ ms: partLength(p, now), worked: p.kind === "work" })),
        visits: [{ visit: group[0]!, column: 0, parts: parts.map((part, i) => ({ part, from: i, to: i + 1 })) }],
        columns: 1,
      };
    const times = [...new Set(parts.flatMap((p) => [p.start, p.end ?? now]))].sort((a, b) => a - b);
    if (times.length === 1) times.push(times[0]!);
    const rows = times.slice(1).map((until, i) => ({
      ms: until - times[i]!,
      worked: parts.some((p) => p.kind === "work" && p.start < until && (p.end ?? now) > times[i]!),
    }));
    /** Until when each column is taken, by row, and what came last in it. */
    const columns: number[] = [];
    const placed = group.map((visit) => {
      // What took no time has no row of its own, and is left out unless it is all there was.
      const long = visit.parts.filter((p) => partLength(p, now) > 0);
      const spans = (long.length > 0 ? long : visit.parts.slice(-1)).map((part) => {
        const from = Math.min(times.indexOf(part.start), rows.length - 1);
        return { part, from, to: Math.max(times.indexOf(part.end ?? now), from + 1) };
      });
      // Under what ended last before it, which is most likely what led to it.
      const free = columns.flatMap((until, column) => (until <= spans[0]!.from ? [column] : []));
      const column = free.length > 0 ? free.reduce((a, b) => (columns[b]! > columns[a]! ? b : a)) : columns.length;
      columns[column] = spans.at(-1)!.to;
      return { visit, column, parts: spans };
    });
    return { rows, visits: placed, columns: columns.length };
  });
  const all = measured.flatMap((g) => g.rows);
  const worked = all.reduce((ms, r) => ms + (r.worked ? r.ms : 0), 0);
  const drawn = (r: (typeof all)[number]) => (r.worked ? r.ms : Math.min(r.ms, worked * LONGEST_WAIT));
  const total = all.reduce((ms, r) => ms + drawn(r), 0);
  return measured.map((g) => ({ ...g, rows: g.rows.map((r) => (total > 0 ? drawn(r) / total : 0)) }));
}
