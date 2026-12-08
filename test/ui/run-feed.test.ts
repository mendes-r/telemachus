import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { runFeed } from "../../src/ui/run-feed.js";
import { reduceRun } from "../../src/ui/run-model.js";

const feed = (events: RunEvent[]) => runFeed(reduceRun(events));
const started = (step: string): RunEvent => ({ type: "step-started", step });
const turn = (step: string, n: number): RunEvent => ({ type: "turn", step, turn: n });
const says = (step: string, text: string): RunEvent => ({ type: "activity", step, text });
const thinks = (step: string, text: string): RunEvent => ({ type: "reasoning", step, text });
const output = (step: string): RunEvent => ({ type: "step-output", step, output: "out" });
const call = (step: string, tool: string, extra: { failed?: boolean; refused?: boolean } = {}): RunEvent => ({
  type: "tool-call",
  step,
  tool,
  args: {},
  result: "r",
  ...extra,
});

describe("runFeed", () => {
  it("has one section per visit, closed once the Step has its Output", () => {
    const sections = feed([started("a"), says("a", "A"), output("a"), started("b"), started("a")]);
    expect(sections.map((s) => [s.key, s.name, s.open])).toEqual([
      ["a:1", "a", false],
      ["b:1", "b", true],
      ["a:2", "a (visit 2)", true],
    ]);
  });

  it("says which Step's context a visit continues, and shows only its own part", () => {
    const sections = feed([
      started("a"),
      says("a", "A-TEXT"),
      output("a"),
      { type: "step-started", step: "b", continues: "a" },
      says("b", "B-TEXT"),
    ]);
    expect(sections.map((s) => s.continues)).toEqual([undefined, "a"]);
    expect(sections[1]!.items).toEqual([{ kind: "reply", text: "B-TEXT" }]);
  });

  it("shows each compaction in the Step's section", () => {
    const [section] = feed([started("a"), { type: "compacted", step: "a", tokensBefore: 190000, tokensAfter: 12000 }]);
    expect(section!.items).toEqual([
      { kind: "note", text: "The Provider compacted the context (190k to 12k tokens): the model may have lost detail" },
    ]);
  });

  it("carries a Step's Output only when the last reply does not already show it", () => {
    const [same, other] = feed([
      started("a"),
      says("a", "out\n"),
      output("a"),
      started("b"),
      says("b", "B"),
      output("b"),
    ]);
    expect(same!.output).toBeUndefined();
    expect(other!.output).toBe("out");
  });

  it("keeps a failed or cancelled Step open", () => {
    const [section] = feed([started("a"), { type: "run-finished", status: "cancelled" }]);
    expect(section.open).toBe(true);
  });

  it("joins the streamed reply, one block per Turn", () => {
    const [section] = feed([
      started("a"),
      turn("a", 1),
      says("a", "Hel"),
      says("a", "lo"),
      turn("a", 2),
      says("a", "Bye"),
    ]);
    expect(section.items).toEqual([
      { kind: "reply", text: "Hello" },
      { kind: "reply", text: "Bye" },
    ]);
  });

  it("names each skill, tool and MCP call, and marks the ones that did not work", () => {
    const [section] = feed([
      started("a"),
      { type: "skill-loaded", step: "a", skill: "house-style", how: "required" },
      { type: "skill-refused", step: "a", skill: "secret" },
      call("a", "read_file"),
      call("a", "github__list_issues", { failed: true }),
      call("a", "shell", { refused: true }),
    ]);
    expect(section.items).toEqual([
      { kind: "call", type: "skill", name: "house-style", failed: false },
      { kind: "call", type: "skill", name: "secret", failed: true },
      { kind: "call", type: "tool", name: "read_file", failed: false },
      { kind: "call", type: "mcp", name: "github/list_issues", failed: true },
      { kind: "call", type: "tool", name: "shell", failed: true },
    ]);
  });

  it("shows reasoning only while it is the latest thing the model is doing", () => {
    const so_far: RunEvent[] = [started("a"), turn("a", 1), thinks("a", "Let me "), thinks("a", "see.")];
    expect(feed(so_far)[0].reasoning).toBe("Let me see.");
    for (const next of [says("a", "Right."), call("a", "read_file"), thinks("a", "")])
      expect(feed([...so_far, next])[0].reasoning).toBe("");
    expect(feed([...so_far, { type: "run-finished", status: "failed" }])[0].reasoning).toBe("");
  });

  it("shows a question with its answer, an approval decision and a failed attempt where they happened", () => {
    const asked = { step: "a", attempt: 1, question: "Which?", askedAt: "t", questionId: "q1" };
    const [section] = feed([
      started("a"),
      { type: "question-asked", ...asked },
      { type: "question-answered", ...asked, answer: "That.", outcome: "answered", waitedMs: 1 },
      { type: "attempt-failed", step: "a", attempt: 1, maxAttempts: 3, errors: ["bad"], output: "x" },
      { type: "approval-decided", step: "a", decision: "rejected", comment: "Shorter" },
    ]);
    expect(section.items).toEqual([
      { kind: "question", id: "q1", question: "Which?", answer: "That.", outcome: "answered" },
      { kind: "note", text: "Attempt 1 of 3 failed" },
      { kind: "note", text: "Rejected: Shorter" },
    ]);
  });
});
