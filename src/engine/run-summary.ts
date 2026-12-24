/**
 * A finished Run as the model of a Retrospective reads it: a summary that stays small whatever the record holds, and the
 * record's events, a part at a time. An event is named by its index in the record's `events`, everywhere: in the
 * summary, in what is looked up, in a finding and in the saved report. A finished Run's events never change.
 */
import type { RunEvent, RunRecord } from "./runs.js";
import { STOPPED_DURING_RUN } from "./runs.js";
import { timesKept, type AttemptTime, type ExaminedRun, type ExaminedVisit, type VisitTime } from "./run-times.js";

/** The most characters a summary has, but for the line that says it was cut. */
export const MAX_SUMMARY = 60_000;
/** The visits told in full: those that took longest, and the last. The others get a line each, up to `BRIEF`. */
const FULL = 25;
const BRIEF = 60;
/** The calls named one by one, over all visits told in full. */
const CALLS = 150;
const INPUTS = 20;
/** What is told of the attempts, questions, errors and tools of one visit. */
const PER_VISIT = 8;

const DEFAULT_PART = 8_000;
const MAX_PART = 20_000;
const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

const number = (n: number) => n.toLocaleString("en-US");
const characters = (text: string) => `${number(text.length)} ${text.length === 1 ? "character" : "characters"}`;

/** The start of a text, with how long the whole is when that is not all of it. */
export const shortened = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}… [the first ${number(most)} of ${characters(text)}]` : text;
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

function split(time: AttemptTime & VisitTime): string {
  const parts = (
    [
      ["starting", time.startingMs],
      ["model", time.modelMs],
      ["tools", time.toolsMs],
      ["Operator", time.operatorMs],
      ["paused", time.pausedMs || undefined],
      ["other", time.otherMs || undefined],
    ] as const
  ).flatMap(([part, ms]) => (ms === undefined ? [] : `${part} ${duration(ms)}`));
  const total = time.totalMs === undefined ? undefined : `${duration(time.totalMs)} in all`;
  const known = [total, parts.join(", ")].filter(Boolean).join(": ");
  if (!known) return "not recorded";
  return time.incomplete ? `${known} (the rest is not recorded)` : known;
}

function tokens({ measure, spendLost }: ExaminedVisit): string {
  if (!measure) return "Tokens: not recorded";
  const { inputTokens, inheritedInputTokens, outputTokens, turns, attempts } = measure;
  const inherited = inheritedInputTokens ? ` (about ${number(inheritedInputTokens)} of them inherited context)` : "";
  const lost = spendLost ? "; what its last attempt spent is not recorded" : "";
  return `Measured: ${number(inputTokens)} tokens in${inherited}, ${number(outputTokens)} out, ${number(turns ?? 0)} Turns, ${number(attempts)} attempts${lost}`;
}

const heading = (v: ExaminedVisit) => `Visit ${v.visit} of Step ${name(v.step)} (events ${v.first} to ${v.last})`;

function visitInFull(record: RunRecord, visit: ExaminedVisit, calls: number, outputMost: number): string {
  const inside = record.events
    .slice(visit.first, visit.last + 1)
    .map((event, i) => ({ index: visit.first + i, event }));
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
  // Half of those named took longest, and half gave the model most to read.
  const picked = new Set<Numbered<"tool-call">>();
  const orders = [
    [...made].sort((a, b) => (timeOf(b.event) ?? 0) - (timeOf(a.event) ?? 0)),
    [...made].sort((a, b) => b.event.result.length - a.event.result.length),
  ];
  for (let i = 0; picked.size < Math.min(calls, made.length); i++) picked.add(orders[i % 2]![i >> 1]!);
  const shown = made.filter((c) => picked.has(c));

  const model = record.models?.[visit.step];
  const output = of("step-output").at(-1);
  return lines(
    `## ${heading(visit)}`,
    model && `Model Profile: ${oneLine(`${model.profile} (${model.provider}, ${model.model})`, 200)}`,
    `Time: ${split(visit.time)}`,
    tokens(visit),
    ...(visit.attempts.length > 1
      ? some(
          visit.attempts,
          PER_VISIT,
          (a) => `- attempt from event ${a.first}: ${number(a.turns)} Turns; ${split(a.time)}`,
          "attempts",
        )
      : []),
    ...some(
      of("attempt-failed"),
      PER_VISIT,
      ({ index, event }) =>
        `- event ${index}: attempt ${event.attempt} failed its checks: ${oneLine(event.errors.join("; "), 300)}`,
      "failed attempts",
    ),
    ...some(
      inside.filter((x) => ["skill-loaded", "skill-refused", "compacted", "image-left-out"].includes(x.event.type)),
      PER_VISIT,
      ({ index, event }) => `- event ${index}: ${described(event)}`,
      "such events",
    ),
    ...some(
      inside.filter((x) => x.event.type === "run-paused" || x.event.type === "approval-decided"),
      PER_VISIT,
      ({ index, event }) => `- event ${index}: ${described(event)}`,
      "pauses and decisions",
    ),
    ...some(
      of("question-answered"),
      PER_VISIT,
      ({ index, event }) => `- event ${index}: ${described(event)}`,
      "Operator Questions",
    ),
    made.length > 0 && "Tool calls in all (their times added up, so calls that overlapped count more than once):",
    ...some(
      [...tools].sort(([, a], [, b]) => (b.ms ?? 0) - (a.ms ?? 0) || b.n - a.n),
      PER_VISIT,
      ([tool, t]) =>
        `- ${oneLine(tool, 80)}: ${number(t.n)} calls, ${t.ms === undefined ? "time not recorded" : duration(t.ms)}, ${number(t.bad)} failed or refused, results ${number(t.size)} characters`,
      "tools",
    ),
    shown.length > 0 &&
      (shown.length < made.length
        ? `The ${shown.length} of ${number(made.length)} calls that took longest or returned most:`
        : "The calls:"),
    ...shown.map(({ index, event }) => `- event ${index}: ${callLine(event)}`),
    output
      ? `Output (event ${output.index}, ${characters(output.event.output)}): ${shortened(output.event.output, outputMost)}`
      : "It gave no Output.",
  );
}

/** How much a visit is worth telling in full. */
const weight = ({ time, measure }: ExaminedVisit) =>
  (time.modelMs ?? 0) + (time.toolsMs ?? 0) || measure?.latencyMs || time.totalMs || 0;

const TIMES = {
  kept: "",
  missing:
    "This Run was saved before such times were kept: the record has no times for its Turns and tool calls, so how a Step's time splits is not known.",
  partly:
    "Part of this Run was saved before such times were kept: some of its Turns and tool calls have no times, so the split of a Step's time is not complete.",
};

export function runSummary(record: RunRecord, run: ExaminedRun): string {
  const { visits, events } = run;
  const inputs = Object.entries(record.inputs);
  const last = visits.at(-1);
  const full = new Set(
    [...visits].sort((a, b) => Number(b === last) - Number(a === last) || weight(b) - weight(a)).slice(0, FULL),
  );
  const calls = Math.max(3, Math.min(20, Math.floor(CALLS / Math.max(1, full.size))));
  const outputMost = Math.max(400, Math.min(2000, Math.floor(15_000 / Math.max(1, full.size))));
  const stopped = record.error === STOPPED_DURING_RUN;
  const took = record.finishedAt ? Date.parse(record.finishedAt) - Date.parse(record.startedAt) : undefined;
  let brief = 0;
  const told = visits.flatMap((v) => {
    if (full.has(v)) return visitInFull(record, v, calls, outputMost);
    return brief++ < BRIEF ? `## ${heading(v)}\nIn brief: ${split(v.time)}. ${tokens(v)}` : [];
  });
  const text = [
    lines(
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
        ([key, value]) => `- ${oneLine(key, 80)}: ${shortened(String(value), 600)}`,
        "Run Inputs",
      ),
    ),
    ...told,
    ...(brief > BRIEF ? [`And ${number(brief - BRIEF)} more visits: list_events finds them.`] : []),
  ].join("\n\n");
  if (text.length <= MAX_SUMMARY) return text;
  return `${text.slice(0, MAX_SUMMARY)}\n[The summary is cut here: ${number(text.length - MAX_SUMMARY)} more characters. list_events and read_event give the rest.]`;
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
    case "attempt-failed":
      return `attempt ${e.attempt} of ${e.maxAttempts} failed its checks: ${oneLine(e.errors.join("; "), 300)}`;
    case "run-paused":
      return `paused (${e.kind ?? "for the Operator"}): ${oneLine(e.reason, 300)}`;
    case "approval-decided":
      return `the Operator ${e.decision} the Output${e.comment ? `: ${oneLine(e.comment, 300)}` : ""}`;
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

const whole = (n: number | undefined, fallback: number, least: number, most: number) =>
  n === undefined || !Number.isFinite(n) ? fallback : Math.min(most, Math.max(least, Math.floor(n)));

/** A part of a text, with where it lies in the whole and where the next part starts. */
export function partOf(text: string, what: string, { offset, limit }: { offset?: number; limit?: number }): string {
  const from = whole(offset, 0, 0, text.length);
  const to = Math.min(text.length, from + whole(limit, DEFAULT_PART, 1, MAX_PART));
  const more = to < text.length ? ` Go on with offset ${to}.` : "";
  return `${what}, characters ${from} to ${to} of ${text.length}.${more}\n\n${text.slice(from, to)}`;
}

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
  const page: string[] = [];
  let index = whole(from, 0, 0, events.length);
  for (; index < events.length && page.length < most; index++) {
    const e = events[index]!;
    if (e.type === "activity") {
      // One line for all of them, wherever among them the page starts.
      const around = writtenAround(events, index);
      const text = written(events, around);
      index = around.last;
      if (wanted && !text.toLowerCase().includes(wanted)) continue;
      page.push(
        `events ${around.first} to ${around.last}: text the model wrote in ${name(e.step)}, ${characters(text)}: ${oneLine(text, 150)}`,
      );
      continue;
    }
    if (wanted && !eventText(e).toLowerCase().includes(wanted)) continue;
    const told = described(e);
    page.push(`event ${index}: ${e.type}${"step" in e ? ` of ${name(e.step)}` : ""}${told ? `, ${told}` : ""}`);
  }
  if (page.length === 0) return `There are no events${wanted ? " containing that text" : ""} from ${from ?? 0} on.`;
  if (index < events.length) page.push(`[There are more: go on from ${index}.]`);
  return page.join("\n");
}
