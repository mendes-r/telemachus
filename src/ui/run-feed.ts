import type { ImageRef, QuestionOutcome, RunEvent } from "../engine/index.js";
import { decidingField, handedOn, pickedValues, routeFor } from "../engine/output-fields.js";
import { waitingSteps, type StepStatus, type Visit } from "../engine/run-state.js";
import { joined } from "../engine/text.js";
import { ASK_OPERATOR_TOOL, isMcpTool } from "../engine/tool-names.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { compact } from "./format.js";
import { callSubject } from "./run-log.js";
import { visitLabel, type RunModel } from "./run-model.js";
import { sameData, structured } from "./structured-text.js";

export type CallType = "skill" | "tool" | "mcp";

/** What every item of a visit has. */
interface FeedPlace {
  /**
   * Its place among everything the visit did, counted from 1: what tells it apart when the items around it change. A
   * gap is a reply that is shown as the Output instead.
   */
  n: number;
}

export interface FeedCall extends FeedPlace {
  kind: "call";
  type: CallType;
  name: string;
  failed: boolean;
  /** What a tool call was about and what came of it. Absent for a skill. */
  ran?: { tool: string; what: string; args: unknown; result: string };
}

interface FeedReply extends FeedPlace {
  kind: "reply";
  text: string;
}

export interface FeedReasoning extends FeedPlace {
  kind: "reasoning";
  text: string;
  /** The model is still at it: nothing else has happened since. */
  streaming: boolean;
}

export type FeedItem =
  /** What the model said in one Turn, or a part of it when reasoning came in between. */
  | FeedReply
  /** One stretch of the model's reasoning. Only the page has it: it is never saved. */
  | FeedReasoning
  /** A skill load or a tool call; `failed` also covers a refused one. */
  | FeedCall
  /** An Operator Question, with no `outcome` while it waits. */
  | FeedQuestion
  | FeedNote;

interface FeedQuestion extends FeedPlace {
  kind: "question";
  id?: string;
  question: string;
  answer?: string;
  images?: ImageRef[];
  outcome?: QuestionOutcome;
}

interface FeedNote extends FeedPlace {
  kind: "note";
  text: string;
}

/** One visit to a Step, as the Run panel shows it. */
export interface FeedSection {
  key: string;
  step: string;
  name: string;
  /** `stopped` when the Run ended or paused part-way through it, and it is not what failed the Run. */
  status: StepStatus | "stopped";
  /** Its last item is a reply the model is still writing. */
  replying: boolean;
  /**
   * Open unless the Operator says otherwise: a visit is closed once it has its Output, another has started and nothing
   * of it waits on the Operator.
   */
  open: boolean;
  items: FeedItem[];
  /** The Step whose context this visit continues, itself when it ran last in it: its own part is all the section shows. */
  continues?: string;
  /** The Step's Output, when the last reply doesn't already show it. */
  output?: string;
  /** The Run's events that belong to it, in order: see `placeOfEvent`. */
  events: FeedEvent[];
}

/** One event of a visit, by its place in the Run's record, and the item that shows it, if one does. */
interface FeedEvent {
  event: number;
  type: RunEvent["type"];
  item?: number | "output";
}

const textOf = (reply: FeedReply[] = []) => reply.map((part) => part.text).join("");

const callItem = (type: CallType, name: string, failed: boolean, ran?: FeedCall["ran"]): Omit<FeedCall, "n"> => ({
  kind: "call",
  type,
  name,
  failed,
  ...(ran ? { ran } : {}),
});

/** How a visit stands: `stopped` when the Run ended or paused part-way through it, and it is not what failed the Run. */
export const visitStatus = (visit: Visit): FeedSection["status"] => {
  if (visit.state === "done") return "succeeded";
  if (visit.state === "active") return "running";
  return visit.failed ? "failed" : "stopped";
};

/** The Run as a feed: what happened in each visit, in order. Derived from the events alone, like the RunModel. */
export function runFeed(model: RunModel): FeedSection[] {
  const sections: FeedSection[] = [];
  /** The latest section of each Step: where its events belong. */
  const current = new Map<string, FeedSection>();
  /** Sections whose last reply is still being streamed. */
  const replying = new Set<FeedSection>();
  /** The replies of each section, each in the parts reasoning cut it into. */
  const replies = new Map<FeedSection, FeedReply[][]>();
  /** The block of reasoning each section is streaming. */
  const reasoning = new Map<FeedSection, FeedReasoning>();
  /** The closed questions of each section whose call is still to come, in the order they were closed. */
  const uncalled = new Map<FeedSection, FeedQuestion[]>();
  /** The sections with an Output. */
  const answered = new Set<FeedSection>();
  /** The sections with an Output that another visit has started since. */
  const passed = new Set<FeedSection>();
  /** How many items each section has been given. */
  const given = new Map<FeedSection, number>();
  /** The place of the event at hand in the Run's record, which has no reasoning, and what shows it. */
  let event = -1;
  let shownBy: FeedEvent["item"];
  const add = <T extends FeedItem>(section: FeedSection, item: Omit<T, "n">): T => {
    const n = (given.get(section) ?? 0) + 1;
    shownBy = n;
    given.set(section, n);
    const placed = { ...item, n } as T;
    section.items.push(placed);
    return placed;
  };
  const endReasoning = (section: FeedSection) => {
    const block = reasoning.get(section);
    if (block) block.streaming = false;
    reasoning.delete(section);
  };
  /** The Steps whose last decision has yet to take effect. */
  const held = new Set(model.decided.map((d) => d.step));
  const follow = (e: RunEvent) => {
    if (e.type === "step-started") {
      const visit = model.visits[sections.length];
      const section: FeedSection = {
        key: `${visit.id}:${visit.visit}`,
        step: visit.id,
        name: visitLabel(visit),
        status: visitStatus(visit),
        replying: false,
        open: true,
        items: [],
        events: [],
        ...(e.continues ? { continues: e.continues } : {}),
      };
      for (const earlier of answered) passed.add(earlier);
      sections.push(section);
      current.set(e.step, section);
      return;
    }
    // Where one Parallel Path waits, the others go on.
    if ((e.type === "run-paused" && !e.othersGoOn) || e.type === "run-finished") {
      sections.forEach(endReasoning);
      return;
    }
    const section = "step" in e ? current.get(e.step) : undefined;
    if (!section) return;
    const { items } = section;
    if (e.type === "reasoning") {
      const block = reasoning.get(section);
      if (!e.text) endReasoning(section);
      else if (block) block.text += e.text;
      else if (e.text.trim())
        reasoning.set(section, add<FeedReasoning>(section, { kind: "reasoning", text: e.text, streaming: true }));
      return;
    }
    endReasoning(section);
    if (e.type === "activity") {
      const last = items.at(-1);
      if (last?.kind === "reply" && replying.has(section)) {
        last.text += e.text;
        shownBy = last.n;
      } else {
        const cut = last?.kind === "reasoning" && replying.has(section);
        const part = add<FeedReply>(section, { kind: "reply", text: e.text });
        const said = replies.get(section) ?? [];
        if (cut) said.at(-1)!.push(part);
        else said.push([part]);
        replies.set(section, said);
      }
      replying.add(section);
      return;
    }
    if (e.type === "step-output") {
      answered.add(section);
      passed.delete(section);
      const said = replies.get(section) ?? [];
      shownBy = "output";
      if (structured(e.output)) {
        // The model often writes the fields it hands on in its reply too: they are shown once, as the Output.
        const repeated = new Set<FeedItem>(said.filter((reply) => sameData(textOf(reply), e.output)).flat());
        section.items = items.filter((i) => !repeated.has(i));
        section.output = e.output;
        const left = new Set<FeedEvent["item"]>([...repeated].map((i) => i.n));
        for (const known of section.events) if (left.has(known.item)) known.item = "output";
      } else {
        const last = said.at(-1);
        const same = !!last && textOf(last).trim() === e.output.trim();
        section.output = same ? undefined : e.output;
        if (same) shownBy = last[0]!.n;
      }
      replying.delete(section);
    } else if (e.type === "turn") replying.delete(section);
    else if (e.type === "skill-loaded") add<FeedCall>(section, callItem("skill", e.skill, false));
    else if (e.type === "skill-refused") add<FeedCall>(section, callItem("skill", e.skill, true));
    else if (e.type === "compacted") {
      const sizes =
        e.tokensBefore !== undefined && e.tokensAfter !== undefined
          ? ` (${compact(e.tokensBefore)} to ${compact(e.tokensAfter)} tokens)`
          : "";
      add<FeedNote>(section, {
        kind: "note",
        text: `The Provider compacted the context${sizes}: the model may have lost detail`,
      });
    } else if (e.type === "image-left-out") {
      add<FeedNote>(section, {
        kind: "note",
        text: `An image in an answer was not read: ${e.why}. The model was given the text alone.`,
      });
    } else if (e.type === "kept-aside") {
      add<FeedNote>(section, {
        kind: "note",
        text: `git can't merge the repository ${e.path}. What the path from ${e.from} made of it is in the folder ${e.at} of the Run's worktree.`,
      });
    } else if (e.type === "tool-call") {
      const what = callSubject(e.args);
      if (e.tool === ASK_OPERATOR_TOOL) {
        // A call is recorded once its question is closed, so of the same question asked twice it is the first left.
        const left = uncalled.get(section) ?? [];
        const own = left.findIndex((q) => q.question === what.trim());
        if (own >= 0) return void (shownBy = left.splice(own, 1)[0]!.n);
      }
      add<FeedCall>(
        section,
        callItem(isMcpTool(e.tool) ? "mcp" : "tool", e.tool.replace("__", "/"), !!(e.failed || e.refused), {
          tool: e.tool,
          what,
          args: e.args,
          result: e.result,
        }),
      );
    } else if (e.type === "question-asked") {
      add<FeedQuestion>(section, { kind: "question", id: e.questionId, question: e.question });
    } else if (e.type === "question-answered") {
      const asked = items.find((i): i is FeedQuestion => i.kind === "question" && !i.outcome && i.id === e.questionId);
      const closed = { answer: e.answer, outcome: e.outcome, ...(e.images ? { images: e.images } : {}) };
      const question =
        asked ?? add<FeedQuestion>(section, { kind: "question", id: e.questionId, question: e.question });
      Object.assign(question, closed);
      shownBy = question.n;
      uncalled.set(section, [...(uncalled.get(section) ?? []), question]);
    } else if (e.type === "attempt-failed") {
      add<FeedNote>(section, { kind: "note", text: `Attempt ${e.attempt} of ${e.maxAttempts} failed` });
    } else if (e.type === "approval-decided") {
      const decided = e.decision === "approved" ? "Approved" : "Rejected";
      const verdict = e.by === "benchmark-run" ? `${decided} by the Measurement` : decided;
      const waits = e.held && held.has(e.step) ? " (takes effect later)" : "";
      add<FeedNote>(section, { kind: "note", text: `${verdict}${waits}${e.comment ? `: ${e.comment}` : ""}` });
    }
  };
  for (const e of model.events) {
    shownBy = undefined;
    follow(e);
    if (e.type === "reasoning") continue;
    event++;
    const section = "step" in e ? current.get(e.step) : undefined;
    section?.events.push({ event, type: e.type, ...(shownBy === undefined ? {} : { item: shownBy }) });
  }
  for (const s of sections) s.replying = s.status === "running" && replying.has(s) && s.items.at(-1)?.kind === "reply";
  for (const step of waitingSteps(model.waits, model.decided)) {
    const section = current.get(step);
    if (section) section.status = "waiting";
  }
  // A visit stays open after its Output, to be read until the next one starts.
  for (const s of sections) s.open = s.status !== "succeeded" || !passed.has(s);
  return sections;
}

/** Where an event is shown: a visit, by its section's key, and the item or the Output in it when there is one. */
export interface EventPlace {
  key: string;
  item?: number | "output";
}

/** Events that stand for a whole visit. */
const OF_THE_VISIT: RunEvent["type"][] = ["step-started", "step-measured"];
/** Events that are followed by what shows them best: a Turn by what it said and did, a pause by what was decided. */
const LOOKS_AHEAD: RunEvent["type"][] = ["turn", "run-paused"];

/**
 * Where the event at `event` in the Run's record is shown. One without a line of its own is shown by the nearest that
 * has one: what follows a Turn or a pause, until the next Turn, or else what came before it in the visit. With neither
 * it is the visit, as for an event of the Run as a whole. Undefined for a Run that never entered a Step.
 */
export function placeOfEvent(sections: FeedSection[], event: number): EventPlace | undefined {
  const section = sections.findLast((s) => s.events[0]!.event <= event) ?? sections[0];
  if (!section) return undefined;
  const { key, events } = section;
  const shown = ({ item }: FeedEvent) =>
    item === "output"
      ? section.output !== undefined
      : // A question that was never closed has no line.
        section.items.some((i) => i.n === item && !(i.kind === "question" && !i.outcome));
  const at = events.findIndex((e) => e.event === event);
  const own = events[at];
  if (!own || OF_THE_VISIT.includes(own.type)) return { key };
  const next = LOOKS_AHEAD.includes(own.type) ? events.slice(at + 1) : [];
  const turn = next.findIndex((e) => e.type === "turn");
  const nearest = shown(own)
    ? own
    : ((turn < 0 ? next : next.slice(0, turn)).find(shown) ?? events.slice(0, at).findLast(shown));
  return nearest ? { key, item: nearest.item! } : { key };
}

/** Calls that worked, one after another, folded into one line. */
export interface FeedCalls {
  kind: "calls";
  calls: FeedCall[];
}

/** How many calls in a row are worth folding: fewer are as quick to read as the line that would replace them. */
const FOLD_FROM = 3;

/**
 * The items with each stretch of calls that worked folded. One that failed always stands on its own, and so does one
 * that `alone` names. A stretch is folded only if `mayFold`, which is asked about its first call.
 */
export function foldCalls(
  items: FeedItem[],
  alone: (call: FeedCall) => boolean = () => false,
  mayFold: (first: FeedCall) => boolean = () => true,
): (FeedItem | FeedCalls)[] {
  const folded: (FeedItem | FeedCalls)[] = [];
  let stretch: FeedCall[] = [];
  const flush = () => {
    if (stretch.length >= FOLD_FROM && mayFold(stretch[0]!)) folded.push({ kind: "calls", calls: stretch });
    else folded.push(...stretch);
    stretch = [];
  };
  for (const item of items) {
    if (item.kind === "call" && !item.failed && !alone(item)) {
      // A reply that went from between two calls still keeps them apart, as they were on screen.
      if (stretch.length > 0 && stretch.at(-1)!.n + 1 !== item.n) flush();
      stretch.push(item);
    } else {
      flush();
      folded.push(item);
    }
  }
  flush();
  return folded;
}

/** What a stretch of calls did, in one line: "Used 4 tools, loaded 1 skill". */
export function callsLabel(calls: FeedCall[]): string {
  const skills = calls.filter((c) => c.type === "skill").length;
  const tools = calls.length - skills;
  const parts = [
    tools > 0 && `used ${tools} ${tools === 1 ? "tool" : "tools"}`,
    skills > 0 && `loaded ${skills} ${skills === 1 ? "skill" : "skills"}`,
  ].filter((p) => p !== false);
  const label = parts.join(", ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** What one Step was handed of a set of Output Fields, in a sentence. */
function handedOnText(workflow: Workflow, from: string, to: string, several: boolean): string {
  const fields = handedOn(workflow, from, to);
  const target = several ? ` to ${to}` : "";
  if (!fields) return `Its whole Output was handed on${target}.`;
  return fields.length === 0
    ? `None of its Output was handed on${target}.`
    : `Handed on${target}: ${fields.join(", ")}.`;
}

/**
 * Which way a Step with several Transitions went, once a visit that followed has started: the Steps, the values that
 * decided it, and what each was handed. Nothing for a Step with one way out, whose next Step is no choice.
 */
export function wayTaken(
  workflow: Workflow | null | undefined,
  sections: FeedSection[],
  at: number,
): string | undefined {
  const section = sections[at]!;
  const step = workflow?.steps.find((s) => s.id === section.step);
  if (!workflow || !step || !section.events.some((e) => e.type === "step-output")) return undefined;
  if (workflow.transitions.filter((t) => t.from === step.id).length < 2) return undefined;
  const later = sections.slice(at + 1);
  const again = later.findIndex((s) => s.step === step.id);
  // Other Parallel Paths have visits of their own among those that follow.
  const followed = new Set((again < 0 ? later : later.slice(0, again + 1)).map((s) => s.step));
  // An Output the last reply already shows is free text, which decides nothing.
  const output = section.output ?? "";
  const taken = routeFor(workflow, step, output);
  if (!taken.some((to) => followed.has(to))) return undefined;
  const field = decidingField(step);
  const why = field ? ` because ${field.name} is ${pickedValues(step, output).join(", ")}` : "";
  const several = taken.length > 1;
  const went = several ? `Started ${joined(taken)} together` : `Went to ${taken[0]}`;
  const handed = taken.map((to) => handedOnText(workflow, step.id, to, several));
  // Of a Step with free text there are no fields to choose from.
  return [`${went}${why}.`, ...(step.output.fields.length > 0 ? handed : [])].join(" ");
}
