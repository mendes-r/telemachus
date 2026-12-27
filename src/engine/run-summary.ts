/**
 * A finished Run as the model of a Retrospective reads it: a summary that stays small whatever the record holds, and the
 * record's events, a part at a time. An event is named by its index in the record's `events`, everywhere: in the
 * summary, in what is looked up, in a finding and in the saved report. A finished Run's events never change.
 */
import { wasFoundStopped, type RunEvent, type RunRecord } from "./runs.js";
import {
  timesKept,
  type AttemptTime,
  type ExaminedAttempt,
  type ExaminedRun,
  type ExaminedVisit,
  type VisitTime,
} from "./run-times.js";
import { characters, number, Page, partOf, shortened, whole } from "./text.js";

/** The most characters a summary has. */
export const MAX_SUMMARY = 60_000;
/** The visits told in full: the last, those that failed and those that took longest. The others get a line each. */
const FULL = 25;
/** The calls named one by one, over all visits told in full. */
const CALLS = 150;
const INPUTS = 20;
/** The most characters of the line that names the calls left out. */
const LEFT_OUT = 1500;

/** How much is told of one visit. */
interface Detail {
  /** The calls named one by one. */
  calls: number;
  /** Characters of its Output. */
  output: number;
  /** Of its attempts, questions, errors and tools, each. */
  each: number;
}
const MOST: Detail = { calls: 20, output: 2000, each: 8 };
const LEAST: Detail = { calls: 3, output: 400, each: 2 };

const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

const oneLine = (text: string, most: number) => shortened(text, most).replace(/\s+/g, " ").trim();

export function duration(ms: number): string {
  if (ms > 0 && ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = Math.round(ms / 1000);
  const parts = [
    [Math.floor(seconds / 3600), "h"],
    [Math.floor(seconds / 60) % 60, "m"],
    [seconds % 60, "s"],
  ] as const;
  return parts.flatMap(([n, unit]) => (n > 0 ? `${n}${unit}` : [])).join(" ") || "0s";
}

const name = (step: string) => `"${oneLine(step, 80)}"`;
const lines = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join("\n");
/** The first of a list, and how many more there are. */
const some = <T>(items: readonly T[], most: number, shown: (item: T) => string, what: string) => [
  ...items.slice(0, most).map(shown),
  ...(items.length > most ? [`- and ${number(items.length - most)} more ${what}`] : []),
];

type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;
interface Numbered<T extends RunEvent["type"]> {
  index: number;
  event: Of<T>;
}

const timeOf = ({ startedAt, at }: Of<"tool-call">) =>
  startedAt && at ? Math.max(0, Date.parse(at) - Date.parse(startedAt)) : undefined;

/** One tool call: how long it took, how it ended, how much it gave back and what it was asked. */
function callLine(e: Of<"tool-call">): string {
  const took = timeOf(e);
  return [
    oneLine(e.tool, 80),
    took === undefined ? "time not recorded" : duration(took),
    ...(e.refused ? ["refused"] : e.failed ? ["failed"] : []),
    `result ${characters(e.result)}`,
    oneLine(JSON.stringify(e.args) ?? "", 200),
  ].join(", ");
}

/** The parts of a time that the record tells, one by one. */
const partsOf = (time: AttemptTime & VisitTime): string =>
  (
    [
      ["starting", time.startingMs],
      ["model", time.modelMs],
      ["tools", time.toolsMs],
      ["Operator", time.operatorMs],
      ["paused", time.pausedMs || undefined],
      ["waiting for other Parallel Paths", time.heldMs || undefined],
      ["other", time.otherMs || undefined],
    ] as const
  )
    .flatMap(([part, ms]) => (ms === undefined ? [] : `${part} ${duration(ms)}`))
    .join(", ");

function attemptTime({ time }: ExaminedAttempt): string {
  const parts = partsOf(time);
  if (!parts) return "time not recorded";
  return time.incomplete ? `${parts} (the rest is not recorded)` : parts;
}

/** The working time a visit measured, which every record has, and what it covers. */
function workMeasured({ measure, measuredAt, unmeasured }: ExaminedVisit): string | undefined {
  if (!measure?.latencyMs) return undefined;
  const waited = measure.waitedMs ? `, which took ${duration(measure.waitedMs)}` : "";
  const covers = unmeasured ? `up to event ${measuredAt}` : "in all its attempts";
  return `${duration(measure.latencyMs)} of work measured (the model and its tools ${covers}, without waits for the Operator's answers${waited})`;
}

function visitTime(visit: ExaminedVisit): string {
  const { time } = visit;
  const total = time.totalMs === undefined ? undefined : `${duration(time.totalMs)} in all`;
  const parts = partsOf(time);
  const known = [total, parts].filter(Boolean).join(": ");
  const unknown = parts ? "the rest of the split is not recorded" : "how it splits is not recorded";
  const told = [known, workMeasured(visit), time.incomplete && unknown].filter(Boolean);
  return told.length > 1 || known ? told.join("; ") : "not recorded";
}

function tokens({ measure, spendLost, unmeasured }: ExaminedVisit): string {
  if (!measure) return "Tokens: not recorded";
  const { inputTokens, inheritedInputTokens, outputTokens, turns, attempts } = measure;
  const inherited = inheritedInputTokens ? ` (about ${number(inheritedInputTokens)} of them inherited context)` : "";
  const lost = spendLost
    ? "; what its last attempt spent is not recorded"
    : unmeasured
      ? `; what it spent from event ${unmeasured.first} on is not recorded`
      : "";
  return `Measured: ${number(inputTokens)} tokens in${inherited}, ${number(outputTokens)} out, ${number(turns ?? 0)} Turns, ${number(attempts)} attempts${lost}`;
}

/** Numbers in order, those that follow each other as one: "3 to 9, 12". */
function ranges(numbers: readonly number[]): string {
  const found: { first: number; last: number }[] = [];
  for (const n of numbers) {
    const last = found.at(-1);
    if (last && n === last.last + 1) last.last = n;
    else found.push({ first: n, last: n });
  }
  const text = found.map(({ first, last }) => (first === last ? `${first}` : `${first} to ${last}`)).join(", ");
  return text.length > LEFT_OUT ? `${text.slice(0, text.lastIndexOf(",", LEFT_OUT))} and more` : text;
}

/** Where its events are. In Parallel Paths, those of visits that went on meanwhile lie among them. */
const eventsOf = ({ first, last, events }: ExaminedVisit) =>
  `events ${first} to ${last}${events.length < last - first + 1 ? "; not all of them its own" : ""}`;
const heading = (v: ExaminedVisit) => `Visit ${v.visit} of Step ${name(v.step)} (${eventsOf(v)})`;
/** Why it ended, when it did so only because of another visit. */
const STOPPED = "It was stopped because a Step in another Parallel Path failed the Run.";

function visitInFull(record: RunRecord, visit: ExaminedVisit, { calls, output: outputMost, each }: Detail): string {
  const inside = visit.events.map((index) => ({ index, event: record.events[index]! }));
  const of = <T extends RunEvent["type"]>(type: T) => inside.filter((x) => x.event.type === type) as Numbered<T>[];

  const made = of("tool-call");
  const tools = new Map<string, { n: number; ms?: number; bad: number; size: number }>();
  for (const { event } of made) {
    const t = tools.get(event.tool) ?? { n: 0, ms: 0, bad: 0, size: 0 };
    const took = timeOf(event);
    t.n++;
    t.ms = t.ms === undefined || took === undefined ? undefined : t.ms + took;
    if (event.refused || event.failed) t.bad++;
    t.size += event.result.length;
    tools.set(event.tool, t);
  }
  // Those that failed come first, for up to half of the places: a short one can be the cause of much that followed.
  // Half of the others took longest, and half gave the model most to read; all of them where no times are known.
  const picked = new Set<Numbered<"tool-call">>();
  const timed = made.some(({ event }) => timeOf(event) !== undefined);
  const bySize = [...made].sort((a, b) => b.event.result.length - a.event.result.length);
  const byTime = timed ? [...made].sort((a, b) => (timeOf(b.event) ?? 0) - (timeOf(a.event) ?? 0)) : bySize;
  // Without an Output, what it did last is where it broke off.
  const output = of("step-output").at(-1);
  if (!output && made.length > 0) picked.add(made.at(-1)!);
  const bad = made.filter(({ event }) => event.failed || event.refused).slice(0, Math.ceil(calls / 2));
  for (const c of bad) if (picked.size < calls) picked.add(c);
  for (let i = 0; picked.size < Math.min(calls, made.length); i++) picked.add((i % 2 ? bySize : byTime)[i >> 1]!);
  const shown = made.filter((c) => picked.has(c));
  // Any of these may have taken long: nothing tells.
  const untold = made.filter((c) => !picked.has(c) && timeOf(c.event) === undefined).map((c) => c.index);

  const model = record.models?.[visit.step];
  return lines(
    `## ${heading(visit)}`,
    model && `Model Profile: ${oneLine(`${model.profile} (${model.provider}, ${model.model})`, 200)}`,
    visit.stopped && STOPPED,
    `Time: ${visitTime(visit)}`,
    tokens(visit),
    ...(visit.attempts.length > 1
      ? some(
          visit.attempts,
          each,
          (a) => `- attempt from event ${a.first}: ${number(a.turns)} Turns; ${attemptTime(a)}`,
          "attempts",
        )
      : []),
    ...some(
      of("attempt-failed"),
      each,
      ({ index, event }) =>
        `- event ${index}: attempt ${event.attempt} failed its checks: ${oneLine(event.errors.join("; "), 300)}`,
      "failed attempts",
    ),
    ...some(
      inside.filter((x) =>
        ["skill-loaded", "skill-refused", "compacted", "image-left-out", "kept-aside"].includes(x.event.type),
      ),
      each,
      ({ index, event }) => `- event ${index}: ${described(event)}`,
      "such events",
    ),
    ...some(
      inside.filter((x) => x.event.type === "run-paused" || x.event.type === "approval-decided"),
      each,
      ({ index, event }) => `- event ${index}: ${described(event)}`,
      "pauses and decisions",
    ),
    ...some(
      of("question-answered"),
      each,
      ({ index, event }) => `- event ${index}: ${described(event)}`,
      "Operator Questions",
    ),
    made.length > 0 && "Tool calls in all (their times added up, so calls that overlapped count more than once):",
    ...some(
      [...tools].sort(([, a], [, b]) => (b.ms ?? 0) - (a.ms ?? 0) || b.n - a.n),
      each,
      ([tool, t]) =>
        `- ${oneLine(tool, 80)}: ${number(t.n)} calls, ${t.ms === undefined ? "time not recorded" : duration(t.ms)}, ${number(t.bad)} failed or refused, results ${number(t.size)} characters`,
      "tools",
    ),
    shown.length > 0 &&
      (shown.length < made.length
        ? `The ${shown.length} of ${number(made.length)} calls that ${bad.length > 0 ? "failed, " : ""}${timed ? "took longest or " : bad.length > 0 ? "or " : ""}returned most${output ? "" : ", and the last"}:`
        : "The calls:"),
    ...shown.map(({ index, event }) => `- event ${index}: ${callLine(event)}`),
    untold.length > 0 &&
      `Left out, with no time recorded to tell which took long (list_events shows them): events ${ranges(untold)}`,
    output
      ? `Output (event ${output.index}, ${characters(output.event.output)}): ${shortened(output.event.output, outputMost)}`
      : "It gave no Output.",
  );
}

/** The least that is told of a visit: one line, with what was worked out of it. */
function visitLine(v: ExaminedVisit): string {
  const { measure, time } = v;
  const step = v.step.length > 40 ? `${v.step.slice(0, 40)}…` : v.step;
  const figures = [
    time.totalMs !== undefined && `${duration(time.totalMs)} in all`,
    measure?.latencyMs && `${duration(measure.latencyMs)} of work`,
    measure
      ? `${number(measure.inputTokens)} tokens in, ${number(measure.outputTokens)} out, ${number(measure.turns ?? 0)} Turns, ${number(measure.attempts)} attempts`
      : "tokens not recorded",
    v.spendLost && (v.stopped ? "was stopped, as a Step in another Parallel Path failed the Run" : "failed"),
    (v.spendLost || v.unmeasured) && "more was spent than is recorded",
  ];
  return `## Visit ${v.visit} of Step "${step.replace(/\s+/g, " ")}" (${eventsOf(v)}): ${figures.filter(Boolean).join(", ")}`;
}

/** How much a visit is worth telling in full. */
const weight = ({ time, measure }: ExaminedVisit) =>
  Math.max((time.modelMs ?? 0) + (time.toolsMs ?? 0), measure?.latencyMs ?? 0) || time.totalMs || 0;

/**
 * The visits, in the order of the Run, in at most `room` characters. Every one gets a line, and what room is left goes
 * to telling more: of the last, where a Run that failed did so, then of those that failed or had an attempt fail, then
 * of those that took longest. Undefined when there is no room for a line of each, unless they may be left out.
 */
function toldVisits(
  record: RunRecord,
  visits: readonly ExaminedVisit[],
  room: number,
  last: Detail,
  mayLeaveOut: boolean,
): string[] | undefined {
  const failed = new Set(
    visits.filter(
      (v) => (v.spendLost && !v.stopped) || v.events.some((i) => record.events[i]!.type === "attempt-failed"),
    ),
  );
  // What failed the Run need not have begun last: others may have gone on beside it.
  const end = visits.findLast((v) => v.spendLost && !v.stopped) ?? visits.at(-1);
  const order = [...visits].sort(
    (a, b) =>
      Number(b === end) - Number(a === end) ||
      Number(failed.has(b)) - Number(failed.has(a)) ||
      weight(b) - weight(a) ||
      a.first - b.first,
  );
  const told = new Map<ExaminedVisit, string>();
  let left = room;
  /** Tells this of a visit, in place of what was told of it, if there is room. */
  const tell = (visit: ExaminedVisit, text: string): boolean => {
    const before = told.get(visit);
    const more = text.length + BETWEEN.length - (before === undefined ? 0 : before.length + BETWEEN.length);
    if (more > left) return false;
    told.set(visit, text);
    left -= more;
    return true;
  };
  if (end) tell(end, visitInFull(record, end, last));
  const leftOut = order.filter((v) => !told.has(v) && !tell(v, visitLine(v))).length;
  if (leftOut > 0 && !mayLeaveOut) return undefined;

  const full = Math.min(visits.length, FULL);
  const share: Detail = {
    calls: Math.max(LEAST.calls, Math.min(MOST.calls, Math.floor(CALLS / full))),
    output: Math.max(LEAST.output, Math.min(MOST.output, Math.floor(15_000 / full))),
    each: MOST.each,
  };
  for (const visit of order.slice(0, FULL)) {
    if (visit === end || !told.has(visit)) continue;
    if (!tell(visit, visitInFull(record, visit, share))) tell(visit, visitInFull(record, visit, LEAST));
  }
  return [
    ...visits.flatMap((v) => told.get(v) ?? []),
    ...(leftOut > 0
      ? [`And ${number(leftOut)} more visits, left out here: list_events with containing "step-started" finds them.`]
      : []),
  ];
}
/** What stands between the parts of the summary. */
const BETWEEN = "\n\n";
/** Room for the line that says how many visits were left out. */
const LEFT_OUT_LINE = 150;

const TIMES = {
  kept: "",
  missing:
    "This Run was saved before such times were kept: the record has no times for its Turns and tool calls, so how a Step's time splits is not known. What each visit worked in all was measured.",
  partly:
    "Part of this Run was saved before such times were kept: some of its Turns and tool calls have no times, so the split of a Step's time is not complete.",
};

/** What the summary says of the Run as a whole. `inputMost` is how much of each Run Input. */
function runInShort(record: RunRecord, { visits, events }: ExaminedRun, inputMost: number): string {
  const inputs = Object.entries(record.inputs);
  const stopped = events.some((e) => e.type === "run-finished" && wasFoundStopped(e));
  const took = record.finishedAt ? Date.parse(record.finishedAt) - Date.parse(record.startedAt) : undefined;
  return lines(
    "# The Run",
    `Workflow: ${oneLine(record.workflowName, 200)}`,
    `It ${record.status}${record.error ? `: ${shortened(record.error, 1500)}` : "."}`,
    stopped
      ? "When it stopped is not recorded: it was found so when Telemachus was started again."
      : took !== undefined && `From start to end: ${duration(took)}, pauses included.`,
    `Its record has events 0 to ${number(events.length - 1)}, and ${number(visits.length)} ${visits.length === 1 ? "visit" : "visits"} to its Steps.`,
    record.draft && "It is a Draft Run: something it used was not committed.",
    TIMES[timesKept(events)],
    inputs.length > 0 && "Run Inputs:",
    ...some(
      inputs,
      INPUTS,
      ([key, value]) => `- ${oneLine(key, 80)}: ${shortened(String(value), inputMost)}`,
      "Run Inputs",
    ),
  );
}

export function runSummary(record: RunRecord, run: ExaminedRun): string {
  // The last visit and the Run Inputs are shortened only when there is no room for a line of every visit otherwise.
  for (const [inputMost, last, mayLeaveOut] of [
    [600, MOST, false],
    [150, MOST, false],
    [150, LEAST, false],
    [150, MOST, true],
  ] as const) {
    const short = runInShort(record, run, inputMost);
    const room = MAX_SUMMARY - short.length - LEFT_OUT_LINE;
    const visits = toldVisits(record, run.visits, room, last, mayLeaveOut);
    if (visits) return [short, ...visits].join(BETWEEN);
  }
  throw new Error("unreachable: the last of these leaves out what has no room");
}

/** An event in a few words, but for what `callLine` says better. */
function described(e: RunEvent): string {
  switch (e.type) {
    case "tool-call":
      return callLine(e);
    case "turn":
      return `Turn ${e.turn}`;
    case "skill-loaded":
      return `skill ${name(e.skill)} loaded (${e.how})`;
    case "skill-refused":
      return `skill ${name(e.skill)} refused`;
    case "compacted":
      return `the Provider compacted the context${e.tokensBefore ? ` from ${number(e.tokensBefore)}` : ""}${e.tokensAfter ? ` to ${number(e.tokensAfter)}` : ""} tokens`;
    case "image-left-out":
      return `an image was not read: ${oneLine(e.why, 200)}`;
    case "kept-aside":
      return `the version of the git repository ${name(e.path)} of the Parallel Path from ${name(e.from)} was kept in ${name(e.at)}`;
    case "attempt-failed":
      return `attempt ${e.attempt} of ${e.maxAttempts} failed its checks: ${oneLine(e.errors.join("; "), 300)}`;
    case "run-paused":
      return `paused (${e.kind ?? "for the Operator"}): ${oneLine(e.reason, 300)}`;
    case "approval-decided":
      return `the Operator ${e.decision} the Output${e.comment ? `: ${oneLine(e.comment, 300)}` : ""}`;
    case "decision-applied":
      return "what the Operator decided took effect, as no other Parallel Path was running any more";
    case "paths-stopped":
      return "every Parallel Path had reached the Joining Step or waited for the Operator";
    case "question-asked":
      return `asked the Operator: ${oneLine(e.question, 300)}`;
    case "question-answered":
      return `asked the Operator: ${oneLine(e.question, 300)}; ${e.outcome} after ${duration(e.waitedMs)}${e.answer ? `: ${oneLine(e.answer, 300)}` : ""}`;
    case "step-output":
      return `Output, ${characters(e.output)}: ${oneLine(e.output, 200)}`;
    case "run-finished":
      return `${e.status}${e.error ? `: ${oneLine(e.error, 300)}` : ""}`;
    case "step-started":
      return e.continues ? `goes on in the context of ${name(e.continues)}` : "";
    case "step-measured":
      return `${number(e.measure.inputTokens)} tokens in, ${number(e.measure.outputTokens)} out`;
    default:
      return "";
  }
}

/** The pieces of text around an `activity` event: the model's words, saved as they came in. */
function writtenAround(events: readonly RunEvent[], index: number): { first: number; last: number } {
  const step = (events[index] as Of<"activity">).step;
  const same = (i: number) => {
    const e = events[i];
    return e?.type === "activity" && e.step === step;
  };
  let first = index;
  let last = index;
  while (same(first - 1)) first--;
  while (same(last + 1)) last++;
  return { first, last };
}
const written = (events: readonly RunEvent[], { first, last }: { first: number; last: number }) =>
  events
    .slice(first, last + 1)
    .map((e) => (e as Of<"activity">).text)
    .join("");

/** An event's fields, texts as they are, so that what is looked for in them can be found. */
const eventText = (event: RunEvent) =>
  Object.entries(event)
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return text?.includes("\n") ? `${key}:\n${text}` : `${key}: ${text}`;
    })
    .join("\n");

/** One event in full, or the part of it asked for. */
export function eventPart(
  events: readonly RunEvent[],
  index: number,
  part: { offset?: number; limit?: number },
): string {
  const event = events[index];
  if (!event) return `There is no event ${index}: the Run has events 0 to ${events.length - 1}.`;
  if (event.type !== "activity") return partOf(eventText(event), `Event ${index} (${event.type})`, part);
  const around = writtenAround(events, index);
  const what = `Events ${around.first} to ${around.last}, text the model wrote in Step ${name(event.step)}`;
  return partOf(written(events, around), what, part);
}

/** A page of the Run's events, a line each, from the event `from`; only those containing a text, when one is given. */
export function eventsPage(
  events: readonly RunEvent[],
  { from, limit, containing }: { from?: number; limit?: number; containing?: string },
): string {
  const most = whole(limit, DEFAULT_PAGE, 1, MAX_PAGE);
  const wanted = containing?.toLowerCase();
  const page = new Page(most);
  const more = (next: number) => [...page.lines, `[There are more: go on from ${next}.]`].join("\n");
  let index = whole(from, 0, 0, events.length);
  for (; index < events.length; index++) {
    const e = events[index]!;
    if (e.type === "activity") {
      // One line for all of them, wherever among them the page starts.
      const around = writtenAround(events, index);
      const text = written(events, around);
      if (!wanted || text.toLowerCase().includes(wanted)) {
        const line = `events ${around.first} to ${around.last}: text the model wrote in ${name(e.step)}, ${characters(text)}: ${oneLine(text, 150)}`;
        if (!page.add(line)) return more(index);
      }
      index = around.last;
      continue;
    }
    if (wanted && !eventText(e).toLowerCase().includes(wanted)) continue;
    const told = described(e);
    const line = `event ${index}: ${e.type}${"step" in e ? ` of ${name(e.step)}` : ""}${told ? `, ${told}` : ""}`;
    if (!page.add(line)) return more(index);
  }
  if (page.lines.length === 0)
    return `There are no events${wanted ? " containing that text" : ""} from ${from ?? 0} on.`;
  return page.lines.join("\n");
}
