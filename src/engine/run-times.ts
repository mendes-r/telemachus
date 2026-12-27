/**
 * Where a finished Run's time went, worked out from the times its events carry (see `RunEvent`), and what some of its
 * events cost together. Pure. What the record doesn't say is left out and marked `incomplete`: nothing is estimated.
 */
import type { Measure } from "./measurements.js";
import { wasFoundStopped, type RunEvent } from "./runs.js";
import { length, ms, outside, union, type Span } from "./spans.js";
import { ASK_OPERATOR_TOOL } from "./tool-names.js";

/** How an attempt's time splits. The parts never overlap. */
export interface AttemptTime {
  /** Before the first Turn: the session's start and, on Claude Code, the wait for the model's first words. */
  startingMs?: number;
  /** Inside a Turn, with no tool running and no question open. */
  modelMs?: number;
  /** Tools running. Calls that overlap are counted once. */
  toolsMs?: number;
  /** Operator Questions open, also while a tool ran beside them. */
  operatorMs?: number;
  /** Some of it is not in the record: the parts given are what is known, and any may be more. */
  incomplete?: true;
}

export interface VisitTime extends AttemptTime {
  /** From the Step's start to its end, pauses included. */
  totalMs?: number;
  /** The Run paused in this visit, until the Operator approved, rejected, resumed or cancelled. */
  pausedMs?: number;
  /** What the Operator decided had yet to take effect: another Parallel Path was running. Absent when nothing did. */
  heldMs?: number;
  /** The rest, such as Telemachus's own work between attempts. Only when every other part is known. */
  otherMs?: number;
}

/** One attempt of a visit. A rejected Output, a failed check and a resume each begin another. */
export interface ExaminedAttempt {
  /** The index of its first event. */
  first: number;
  /** The Turns that started. */
  turns: number;
  time: AttemptTime;
}

export interface ExaminedVisit {
  step: string;
  /** Counted from 1 for each Step. */
  visit: number;
  /** The indexes of its first and last event: in Parallel Paths, those between may be another visit's. */
  first: number;
  last: number;
  /** The indexes of its events, in order. */
  events: number[];
  attempts: ExaminedAttempt[];
  time: VisitTime;
  /** What it measured: the last measurement, which includes the earlier ones. */
  measure?: Measure;
  /** The index of that measurement. */
  measuredAt?: number;
  /** The Run failed or was cancelled in it: its last attempt's time is in its measurement, but not what it spent. */
  spendLost?: true;
  /** It is not what failed the Run: a Step in another Parallel Path did, which stopped it. */
  stopped?: true;
  /** Every stretch it waited for the Operator: its open questions and its pauses. */
  waits: Span[];
  /** Every stretch it did nothing though the Operator had decided, because another Parallel Path was running. */
  held: Span[];
  /** It went on after its last measurement, or has none: what the events' times show of the attempts since. */
  unmeasured?: Unmeasured;
}

/** The attempts of a visit that no measurement includes. */
export interface Unmeasured {
  /** The index of the first event of theirs. */
  first: number;
  /** Of each with known times, from its start to the last thing known of it. It may have lasted longer. */
  spans: Span[];
}

export interface ExaminedRun {
  events: readonly RunEvent[];
  visits: ExaminedVisit[];
  /** By event index, when what the event stands for began and ended; "unknown" when the record doesn't say. */
  spans: ReadonlyMap<number, Span | "unknown">;
}

const spanOf = (start: number | undefined, end: number | undefined): Span | "unknown" =>
  start === undefined || end === undefined ? "unknown" : { start, end: Math.max(start, end) };
const isKnown = (span: Span | "unknown" | undefined): span is Span => typeof span === "object";

/** How much of `spans` lies outside `others`. */
const lengthOutside = (spans: readonly Span[], others: readonly Span[]) => length(outside(spans, others));

/** Whether a Run's Turns and tool calls have times: all, only some (it was resumed by a newer Telemachus), or none. */
export function timesKept(events: readonly RunEvent[]): "kept" | "partly" | "missing" {
  const timed = events.filter((e) => e.type === "turn" || e.type === "tool-call");
  const kept = timed.filter((e) => e.at !== undefined).length;
  return kept === timed.length ? "kept" : kept === 0 ? "missing" : "partly";
}

interface OpenAttempt extends ExaminedAttempt {
  /** When it could begin; undefined when that is not known. */
  start?: number;
  /** Begun by an `attempt-failed`: there is no such attempt if the Step was then out of them. */
  retry?: boolean;
  firstTurn?: number;
  turnSpans: (Span | "unknown")[];
  calls: (Span | "unknown")[];
  waits: Span[];
  /** Without a Turn, all of it was spent starting: until it was stopped. */
  stopped?: number;
  /** From its start to the last thing known of it. */
  shown?: Span;
}

/** Notes that an attempt was going on at these times. */
function show(attempt: OpenAttempt | undefined, ...times: (number | undefined)[]): void {
  if (!attempt) return;
  for (const time of times) {
    if (time === undefined) continue;
    const { start, end } = (attempt.shown ??= { start: time, end: time });
    attempt.shown = { start: Math.min(start, time), end: Math.max(end, time) };
  }
}

/** When an event says its Step's attempt was going on. */
function timesOf(e: RunEvent): (number | undefined)[] {
  switch (e.type) {
    case "turn":
    case "turn-ended":
    case "skill-loaded":
    case "skill-refused":
    case "step-output":
    case "run-paused":
      return [ms(e.at)];
    case "tool-call":
      return [ms(e.startedAt), ms(e.at)];
    case "question-asked":
      return [ms(e.askedAt)];
    case "question-answered": {
      const start = ms(e.askedAt);
      return [start, start === undefined ? undefined : start + e.waitedMs];
    }
    default:
      return [];
  }
}

function attemptTime(a: OpenAttempt): AttemptTime {
  const calls = a.calls.filter(isKnown);
  const turns = a.turnSpans.filter(isKnown);
  const began = a.turns > 0 ? a.firstTurn : a.stopped;
  const starting = a.start !== undefined && began !== undefined ? Math.max(0, began - a.start) : undefined;
  const complete = starting !== undefined && turns.length === a.turnSpans.length && calls.length === a.calls.length;
  // Nothing was timed: of an old record, only the questions are known.
  const timed = a.turns === 0 || a.firstTurn !== undefined || calls.length > 0;
  return {
    ...(starting !== undefined ? { startingMs: starting } : {}),
    ...(timed
      ? {
          modelMs: lengthOutside(turns, [...calls, ...a.waits]),
          toolsMs: lengthOutside(calls, a.waits),
          operatorMs: length(a.waits),
        }
      : a.waits.length > 0
        ? { operatorMs: length(a.waits) }
        : {}),
    ...(complete ? {} : { incomplete: true as const }),
  };
}

/** The sum of a part over the attempts; undefined when no attempt knows it. */
function sum(attempts: readonly ExaminedAttempt[], part: "startingMs" | "modelMs" | "toolsMs" | "operatorMs") {
  const known = attempts.flatMap((a) => a.time[part] ?? []);
  return known.length > 0 ? { [part]: known.reduce((x, y) => x + y, 0) } : {};
}

interface OpenVisit extends Omit<ExaminedVisit, "attempts" | "time" | "unmeasured" | "waits" | "held"> {
  start?: number;
  end?: number;
  /** Its Step is at work: it has given no Output, and was not measured, since it last began. */
  working: boolean;
  attempts: OpenAttempt[];
  pauses: (Span | "unknown")[];
  openTurn?: { index: number; start?: number };
  openPause?: { index: number; start?: number };
  held: Span[];
  /** The Operator sent the Step back to work, which has yet to take effect. */
  heldSince?: number;
}

/** What pairs a question with its answer. Two Steps may ask the same at once. */
const questionKey = (e: { step: string; question: string; questionId?: string }) =>
  JSON.stringify([e.step, e.questionId ?? e.question]);

export function examineRun(events: readonly RunEvent[]): ExaminedRun {
  const visits: OpenVisit[] = [];
  const seen: Record<string, number> = {};
  const spans = new Map<number, Span | "unknown">();
  const asked = new Map<string, number>();

  /** The Step's latest visit: Steps in Parallel Paths take turns in the events, so it need not be the Run's latest. */
  const visitOf = (step: string) => visits.findLast((v) => v.step === step);
  const current = (visit: OpenVisit | undefined) => visit?.attempts.at(-1);
  const begin = (visit: OpenVisit | undefined, first: number, start: number | undefined, retry = false) => {
    if (!visit) return;
    visit.attempts.push({
      first,
      turns: 0,
      time: {},
      ...(start !== undefined ? { start } : {}),
      ...(retry ? { retry } : {}),
      turnSpans: [],
      calls: [],
      waits: [],
    });
    show(current(visit), start);
  };
  /** The Operator sent the Step back to work. */
  const goOn = (visit: OpenVisit | undefined, first: number, start: number | undefined) => {
    if (visit) Object.assign(visit, { working: true, end: undefined });
    begin(visit, first, start);
  };
  const endTurn = (visit: OpenVisit | undefined, end: number | undefined) => {
    if (!visit?.openTurn) return;
    const span = spanOf(visit.openTurn.start, end);
    spans.set(visit.openTurn.index, span);
    current(visit)?.turnSpans.push(span);
    delete visit.openTurn;
  };
  const endPause = (visit: OpenVisit | undefined, end: number | undefined) => {
    if (!visit?.openPause) return;
    const span = spanOf(visit.openPause.start, end);
    spans.set(visit.openPause.index, span);
    visit.pauses.push(span);
    delete visit.openPause;
  };
  /** A retry that never came, because the Step had no attempt left. */
  const dropUnusedRetry = (visit: OpenVisit | undefined) => {
    const attempt = current(visit);
    if (attempt?.retry && attempt.turns === 0) visit!.attempts.pop();
  };

  events.forEach((e, index) => {
    if (e.type === "step-started") {
      seen[e.step] = (seen[e.step] ?? 0) + 1;
      const start = ms(e.at);
      const visit: OpenVisit = {
        step: e.step,
        visit: seen[e.step]!,
        first: index,
        last: index,
        events: [index],
        ...(start !== undefined ? { start } : {}),
        working: true,
        attempts: [],
        pauses: [],
        held: [],
      };
      visits.push(visit);
      begin(visit, index + 1, start);
      return;
    }
    if (e.type === "run-finished") {
      // Telemachus only found it so when it was started again: that is not when the Step stopped.
      const at = wasFoundStopped(e) ? undefined : ms(e.at);
      for (const visit of visits) {
        const waiting = visit.openPause !== undefined;
        endTurn(visit, undefined);
        endPause(visit, at);
        dropUnusedRetry(visit);
        if (!visit.working && !waiting) continue;
        // It ends with the Run: any other ended with its Output or its measurement.
        visit.end = at;
        const attempt = current(visit);
        if (attempt) attempt.stopped ??= at;
        if (!waiting) show(attempt, at);
      }
      return;
    }
    const visit = "step" in e ? visitOf(e.step) : undefined;
    if (visit) {
      visit.last = index;
      visit.events.push(index);
    }
    switch (e.type) {
      case "turn": {
        const at = ms(e.at);
        endTurn(visit, at);
        if (e.turn === 1 && (current(visit)?.turns ?? 0) > 0) begin(visit, index, undefined);
        const attempt = current(visit);
        if (attempt) {
          if (attempt.turns++ === 0 && at !== undefined) attempt.firstTurn = at;
        }
        if (visit) visit.openTurn = { index, ...(at !== undefined ? { start: at } : {}) };
        break;
      }
      case "turn-ended":
        endTurn(visit, ms(e.at));
        if (current(visit)) current(visit)!.stopped = ms(e.at);
        break;
      case "tool-call": {
        const span = spanOf(ms(e.startedAt), ms(e.at));
        spans.set(index, span);
        // Without times its question still has them.
        if (e.tool !== ASK_OPERATOR_TOOL) current(visit)?.calls.push(span);
        else if (isKnown(span)) current(visit)?.waits.push(span);
        break;
      }
      case "question-asked":
        asked.set(questionKey(e), index);
        break;
      case "question-answered": {
        const start = ms(e.askedAt);
        const span = spanOf(start, start === undefined ? undefined : start + e.waitedMs);
        spans.set(index, span);
        const question = asked.get(questionKey(e));
        if (question !== undefined) spans.set(question, span);
        if (isKnown(span)) current(visit)?.waits.push(span);
        break;
      }
      case "attempt-failed": {
        // The next attempt begins as this one ends: nothing says when the check was over.
        const end = current(visit)?.stopped;
        endTurn(visit, undefined);
        begin(visit, index + 1, end, true);
        break;
      }
      case "step-output":
        endTurn(visit, undefined);
        if (visit) Object.assign(visit, { end: ms(e.at), working: false });
        break;
      case "step-measured": {
        if (!visit) break;
        visit.measure = e.measure;
        visit.measuredAt = index;
        if (e.failed || e.stopped) visit.spendLost = true;
        else delete visit.spendLost;
        if (e.stopped) visit.stopped = true;
        const at = ms(e.at);
        // Measured without an Output, the Step stopped here, whatever the Run or its other Parallel Paths did after.
        if (visit.working && at !== undefined) {
          Object.assign(visit, { end: at, working: false });
          const attempt = current(visit);
          if (attempt) attempt.stopped ??= at;
        }
        break;
      }
      case "run-paused": {
        endTurn(visit, undefined);
        const at = ms(e.at);
        if (e.kind !== "limit") dropUnusedRetry(visit);
        const attempt = current(visit);
        if (attempt) attempt.stopped ??= at;
        if (visit) visit.openPause = { index, ...(at !== undefined ? { start: at } : {}) };
        break;
      }
      case "run-resumed":
      case "approval-decided": {
        const at = ms(e.at);
        endPause(visit, at);
        const goesOn = e.type === "run-resumed" || e.decision === "rejected";
        if (goesOn && !e.held) goOn(visit, index + 1, at);
        else if (visit) {
          visit.end = at;
          if (goesOn) visit.heldSince = at;
        }
        break;
      }
      case "decision-applied": {
        if (visit?.heldSince === undefined) break;
        const at = ms(e.at);
        const span = spanOf(visit.heldSince, at);
        if (isKnown(span)) visit.held.push(span);
        delete visit.heldSince;
        goOn(visit, index + 1, at);
        break;
      }
    }
    show(current(visit), ...timesOf(e));
  });
  for (const visit of visits) {
    endTurn(visit, undefined);
    endPause(visit, undefined);
  }

  const examined = visits.map(
    ({ start, end, working: _working, heldSince: _since, attempts, pauses, ...visit }): ExaminedVisit => {
      const told = attempts.map((a) => ({ first: a.first, turns: a.turns, time: attemptTime(a) }));
      const paused = pauses.filter(isKnown);
      const span = spanOf(start, end);
      if (events[visit.first]) spans.set(visit.first, span);
      const parts = {
        ...sum(told, "startingMs"),
        ...sum(told, "modelMs"),
        ...sum(told, "toolsMs"),
        ...sum(told, "operatorMs"),
        ...(paused.length > 0 || told.some((a) => a.time.modelMs !== undefined) ? { pausedMs: length(paused) } : {}),
        ...(visit.held.length > 0 ? { heldMs: length(visit.held) } : {}),
      };
      const total = isKnown(span) ? span.end - span.start : undefined;
      const complete = total !== undefined && paused.length === pauses.length && told.every((a) => !a.time.incomplete);
      const since = attempts.filter((a) => a.first > (visit.measuredAt ?? -1));
      const [firstSince] = since;
      return {
        ...visit,
        attempts: told,
        waits: union([...attempts.flatMap((a) => a.waits), ...paused]),
        ...(firstSince
          ? {
              unmeasured: {
                first: firstSince.first,
                spans: since.flatMap(({ shown }) => (shown && shown.end > shown.start ? [shown] : [])),
              },
            }
          : {}),
        time: {
          ...(total !== undefined ? { totalMs: total } : {}),
          ...parts,
          ...(complete
            ? { otherMs: Math.max(0, total - Object.values(parts).reduce((x, y) => x + y, 0)) }
            : { incomplete: true as const }),
        },
      };
    },
  );
  return { events, visits: examined, spans };
}

export interface EvidenceCost {
  /** Time the Steps worked, the model's and the tools'. Absent when no named event has a known time. */
  workMs?: number;
  /** Time spent waiting for the Operator. Absent when there was none. */
  waitMs?: number;
  /** Only of visits named as a whole: the record measures tokens for a visit, never for a Turn or a call. */
  inputTokens?: number;
  outputTokens?: number;
  /** How much text the named tool calls gave the model to read, in characters. */
  resultCharacters?: number;
  /** The record doesn't say what some of them cost, so the figures given are the least it was. */
  incomplete?: true;
}

/** The visit an event belongs to. */
export const visitAt = ({ visits }: Pick<ExaminedRun, "visits">, index: number): ExaminedVisit | undefined =>
  visits.find((v) => v.first <= index && index <= v.last && v.events.includes(index));

/**
 * What the events with these indexes cost together. Each stands for the stretch of time it took: a tool call or a
 * question its own, a `turn` the whole Turn with the calls in it, a `run-paused` the pause, and a `step-started` or
 * `step-measured` the whole visit, the only one that has tokens. Any other event took no time of its own and adds
 * nothing. The stretches are laid over each other before they are measured, so time that overlaps, or an event named
 * twice, is counted once. Within them, time a visit's question was open or it was paused is the Operator's, not work,
 * unless another of the visits was at work then. Time it then waited for other Parallel Paths is neither.
 *
 * A visit whose beginning or end is not known has the time it measured instead, its pauses, and what the events' times
 * show of the attempts it went on with after that. Their tokens are never known.
 */
export function costOfEvents(run: ExaminedRun, named: readonly number[]): EvidenceCost {
  const spans: Span[] = [];
  const work: Span[] = [];
  const count = (visit: ExaminedVisit | undefined, ...more: Span[]) => {
    const own = outside(more, visit?.held ?? []);
    spans.push(...own);
    work.push(...outside(own, visit?.waits ?? []));
  };
  const whole = new Set<ExaminedVisit>();
  let incomplete = false;
  let measuredWork = 0;
  let measuredWait = 0;
  let known = false;
  const indexes = [...new Set(named)];
  for (const index of indexes) {
    const type = run.events[index]?.type;
    const visit = type === "step-started" || type === "step-measured" ? visitAt(run, index) : undefined;
    if (visit) whole.add(visit);
  }
  /** Visits whose own time is not known, counted by what is known of their parts: their events are among those. */
  const measured = new Set<ExaminedVisit>();
  for (const visit of whole) {
    const span = run.spans.get(visit.first);
    if (isKnown(span)) count(visit, span);
    else {
      measured.add(visit);
      if (visit.measure) {
        known = true;
        measuredWork += visit.measure.latencyMs;
        measuredWait += visit.measure.waitedMs ?? 0;
      }
      count(visit, ...(visit.unmeasured?.spans ?? []));
      for (const i of visit.events) {
        if (run.events[i]!.type !== "run-paused") continue;
        const pause = run.spans.get(i);
        if (isKnown(pause)) count(visit, pause);
        else incomplete = true;
      }
    }
    if (!visit.measure || visit.spendLost || visit.unmeasured) incomplete = true;
  }
  let resultCharacters = 0;
  for (const index of indexes) {
    const event = run.events[index];
    if (event?.type === "tool-call") resultCharacters += event.result.length;
    const visit = visitAt(run, index);
    if (visit && (measured.has(visit) || visit.first === index)) continue;
    const span = run.spans.get(index);
    if (isKnown(span)) count(visit, span);
    else if (span) incomplete = true;
  }
  known ||= spans.length > 0;
  const workMs = length(work) + measuredWork;
  const waitMs = length(spans) - length(work) + measuredWait;
  const spent = [...whole].flatMap((v) => v.measure ?? []);
  return {
    ...(known ? { workMs } : {}),
    ...(waitMs > 0 ? { waitMs } : {}),
    ...(spent.length > 0
      ? {
          inputTokens: spent.reduce((n, m) => n + m.inputTokens, 0),
          outputTokens: spent.reduce((n, m) => n + m.outputTokens, 0),
        }
      : {}),
    ...(resultCharacters > 0 ? { resultCharacters } : {}),
    ...(incomplete ? { incomplete: true } : {}),
  };
}
