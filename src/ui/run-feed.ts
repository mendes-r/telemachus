import type { QuestionOutcome } from "../engine/index.js";
import { compact } from "./format.js";
import { visitLabel, type RunModel } from "./run-model.js";

export type CallType = "skill" | "tool" | "mcp";

export type FeedItem =
  /** What the model said in one Turn. */
  | { kind: "reply"; text: string }
  /** A skill load or a tool call; `failed` also covers a refused one. */
  | { kind: "call"; type: CallType; name: string; failed: boolean }
  /** An Operator Question, with no `outcome` while it waits. */
  | { kind: "question"; id?: string; question: string; answer?: string; outcome?: QuestionOutcome }
  | { kind: "note"; text: string };

/** One visit to a Step, as the Run panel shows it. */
export interface FeedSection {
  key: string;
  step: string;
  name: string;
  /** Open unless the Operator says otherwise: a visit is closed once it has its Output. */
  open: boolean;
  items: FeedItem[];
  /** The Step whose Context Bound context this visit continues: its own part is all the section shows. */
  continues?: string;
  /** The Step's Output, when the last reply doesn't already show it. */
  output?: string;
  /** What the model is reasoning right now; empty as soon as it does anything else. */
  reasoning: string;
}

const callItem = (type: CallType, name: string, failed: boolean): FeedItem => ({
  kind: "call",
  type,
  name,
  failed,
});

/** The Run as a feed: what happened in each visit, in order. Derived from the events alone, like the RunModel. */
export function runFeed(model: RunModel): FeedSection[] {
  const sections: FeedSection[] = [];
  /** The latest section of each Step: where its events belong. */
  const current = new Map<string, FeedSection>();
  /** Sections whose last reply is still being streamed. */
  const replying = new Set<FeedSection>();
  for (const e of model.events) {
    if (e.type === "step-started") {
      const visit = model.visits[sections.length];
      const section = {
        key: `${visit.id}:${visit.visit}`,
        step: visit.id,
        name: visitLabel(visit),
        open: visit.state !== "done",
        items: [],
        reasoning: "",
        ...(e.continues ? { continues: e.continues } : {}),
      };
      sections.push(section);
      current.set(e.step, section);
      continue;
    }
    if (e.type === "run-paused" || e.type === "run-finished") {
      for (const s of sections) s.reasoning = "";
      continue;
    }
    const section = "step" in e ? current.get(e.step) : undefined;
    if (!section) continue;
    if (e.type === "reasoning") {
      section.reasoning = e.text ? section.reasoning + e.text : "";
      continue;
    }
    section.reasoning = "";
    const { items } = section;
    if (e.type === "activity") {
      const last = items.at(-1);
      if (last?.kind === "reply" && replying.has(section)) last.text += e.text;
      else items.push({ kind: "reply", text: e.text });
      replying.add(section);
      continue;
    }
    if (e.type === "step-output") {
      const said = items.findLast((i) => i.kind === "reply")?.text;
      section.output = said?.trim() === e.output.trim() ? undefined : e.output;
    } else if (e.type === "turn") replying.delete(section);
    else if (e.type === "skill-loaded") items.push(callItem("skill", e.skill, false));
    else if (e.type === "skill-refused") items.push(callItem("skill", e.skill, true));
    else if (e.type === "compacted") {
      const sizes =
        e.tokensBefore !== undefined && e.tokensAfter !== undefined
          ? ` (${compact(e.tokensBefore)} to ${compact(e.tokensAfter)} tokens)`
          : "";
      items.push({ kind: "note", text: `The Provider compacted the context${sizes}: the model may have lost detail` });
    } else if (e.type === "tool-call") {
      // An MCP tool is offered to the model as `server__tool`.
      const mcp = e.tool.includes("__");
      items.push(callItem(mcp ? "mcp" : "tool", e.tool.replace("__", "/"), !!(e.failed || e.refused)));
    } else if (e.type === "question-asked") {
      items.push({ kind: "question", id: e.questionId, question: e.question });
    } else if (e.type === "question-answered") {
      const asked = items.find((i) => i.kind === "question" && !i.outcome && i.id === e.questionId);
      const closed = { answer: e.answer, outcome: e.outcome };
      if (asked) Object.assign(asked, closed);
      else items.push({ kind: "question", id: e.questionId, question: e.question, ...closed });
    } else if (e.type === "attempt-failed") {
      items.push({ kind: "note", text: `Attempt ${e.attempt} of ${e.maxAttempts} failed` });
    } else if (e.type === "approval-decided") {
      const decided = e.decision === "approved" ? "Approved" : "Rejected";
      const verdict = e.by === "benchmark-run" ? `${decided} by the Benchmark Run` : decided;
      items.push({ kind: "note", text: e.comment ? `${verdict}: ${e.comment}` : verdict });
    }
  }
  return sections;
}
