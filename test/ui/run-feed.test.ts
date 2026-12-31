import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import {
  wayTaken,
  callsLabel,
  foldCalls,
  placeOfEvent,
  runFeed,
  type FeedCall,
  type FeedSection,
} from "../../src/ui/run-feed.js";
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

/** What a section's items say, without the numbers that only tell them apart. */
const content = (section: FeedSection) => section.items.map((item) => ({ ...item, n: undefined }));
const ran = (tool: string) => ({ tool, what: "", args: {}, result: "r" });

describe("runFeed", () => {
  it("has one section per visit, closed once the Step has its Output and another has started", () => {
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
    expect(content(sections[1]!)).toEqual([{ kind: "reply", text: "B-TEXT" }]);
  });

  it("shows each compaction in the Step's section", () => {
    const [section] = feed([started("a"), { type: "compacted", step: "a", tokensBefore: 190000, tokensAfter: 12000 }]);
    expect(content(section!)).toEqual([
      { kind: "note", text: "The Provider compacted the context (190k to 12k tokens): the model may have lost detail" },
    ]);
  });

  it("says in the Step's section that an image of an Answer was not read, and why", () => {
    const [section] = feed([started("a"), { type: "image-left-out", step: "a", why: "the Provider refused it" }]);
    expect(content(section!)).toEqual([
      {
        kind: "note",
        text: "An image in an answer was not read: the Provider refused it. The model was given the text alone.",
      },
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
    expect(content(section)).toEqual([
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
    expect(content(section)).toEqual([
      { kind: "call", type: "skill", name: "house-style", failed: false },
      { kind: "call", type: "skill", name: "secret", failed: true },
      { kind: "call", type: "tool", name: "read_file", failed: false, ran: ran("read_file") },
      { kind: "call", type: "mcp", name: "github/list_issues", failed: true, ran: ran("github__list_issues") },
      { kind: "call", type: "tool", name: "shell", failed: true, ran: ran("shell") },
    ]);
  });

  const block = (text: string, streaming = false) => ({ kind: "reasoning", text, streaming });

  it("shows reasoning at its place, streaming until anything else happens", () => {
    const so_far: RunEvent[] = [started("a"), turn("a", 1), thinks("a", "Let me "), thinks("a", "see.")];
    expect(content(feed(so_far)[0]!)).toEqual([block("Let me see.", true)]);
    for (const next of [says("a", "Right."), call("a", "read_file"), thinks("a", ""), turn("a", 2), output("a")])
      expect(content(feed([...so_far, next])[0]!)[0]).toEqual(block("Let me see."));
    expect(content(feed([...so_far, { type: "run-finished", status: "failed" }])[0]!)).toEqual([block("Let me see.")]);
    // The Operator's own switch is not the model moving on.
    const switched: RunEvent = { type: "answering-changed", answering: false };
    expect(content(feed([...so_far, switched, thinks("a", " Yes.")])[0]!)).toEqual([block("Let me see. Yes.", true)]);
  });

  it("keeps several blocks of reasoning in one Step each at its place", () => {
    const [section] = feed([
      started("a"),
      thinks("a", "One."),
      says("a", "Right."),
      thinks("a", ""),
      turn("a", 2),
      thinks("a", "Two."),
      thinks("a", ""),
      call("a", "read_file"),
      turn("a", 3),
      thinks("a", "\n"),
      thinks("a", "Three."),
    ]);
    expect(content(section!)).toEqual([
      block("One."),
      { kind: "reply", text: "Right." },
      block("Two."),
      { kind: "call", type: "tool", name: "read_file", failed: false, ran: ran("read_file") },
      block("Three.", true),
    ]);
  });

  it("shows an Output once when reasoning came in the middle of the reply that gave it", () => {
    const parts = (first: string, second: string, out: string) =>
      feed([
        started("a"),
        says("a", first),
        thinks("a", "Hm."),
        says("a", second),
        thinks("a", ""),
        { type: "step-output", step: "a", output: out },
      ])[0]!;
    const plain = parts("Done", " now.", "Done now.");
    expect(plain.output).toBeUndefined();
    expect(plain.items.map((i) => i.kind)).toEqual(["reply", "reasoning", "reply"]);
    const fields = parts('{"a":', "1}", '{ "a": 1 }');
    expect(fields.output).toBe('{ "a": 1 }');
    expect(content(fields)).toEqual([block("Hm.")]);
  });

  it("does not fold calls together across a block of reasoning", () => {
    const calls = [call("a", "x"), call("a", "x"), call("a", "x")];
    const [section] = feed([started("a"), ...calls, thinks("a", "Hm."), ...calls]);
    expect(foldCalls(section!.items).map((i) => i.kind)).toEqual(["calls", "reasoning", "calls"]);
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
    expect(content(section)).toEqual([
      { kind: "question", id: "q1", question: "Which?", answer: "That.", outcome: "answered" },
      { kind: "note", text: "Attempt 1 of 3 failed" },
      { kind: "note", text: "Rejected: Shorter" },
    ]);
  });

  it("keeps the newest visit open after its Output, to be read", () => {
    expect(feed([started("a"), output("a")])[0]!.open).toBe(true);
    expect(feed([started("a"), output("a"), started("b")]).map((s) => s.open)).toEqual([false, true]);
  });

  it("says how each visit stands", () => {
    const status = (...events: RunEvent[]) => feed([started("a"), ...events]).map((s) => s.status);
    expect(status()).toEqual(["running"]);
    expect(status(output("a"), started("b"))).toEqual(["succeeded", "running"]);
    expect(status({ type: "run-finished", status: "failed", error: "x" })).toEqual(["failed"]);
    expect(status({ type: "run-finished", status: "cancelled" })).toEqual(["stopped"]);
    expect(status({ type: "question-asked", step: "a", attempt: 1, question: "?", askedAt: "t" })).toEqual(["waiting"]);
    expect(
      status(output("a"), { type: "run-paused", step: "a", reason: "r", kind: "approval", output: "out", to: "b" }),
    ).toEqual(["waiting"]);
  });

  it("shows fields the model also wrote in its reply once, as the Output", () => {
    const fields = JSON.stringify({ verdict: "no", notes: "one\ntwo" });
    const [section] = feed([
      started("a"),
      says("a", "Here is my verdict."),
      turn("a", 2),
      says("a", "```json\n" + JSON.stringify({ notes: "one\ntwo", verdict: "no" }, null, 2) + "\n```"),
      { type: "step-output", step: "a", output: fields },
    ]);
    expect(content(section!)).toEqual([{ kind: "reply", text: "Here is my verdict." }]);
    expect(section!.output).toBe(fields);
  });

  it("says a reply is being written only while it is", () => {
    const writing = [started("a"), turn("a", 1), says("a", "Hel")];
    expect(feed(writing)[0]!.replying).toBe(true);
    for (const next of [turn("a", 2), call("a", "read_file"), output("a")])
      expect(feed([...writing, next])[0]!.replying).toBe(false);
  });

  it("shows an Operator Question once, not also as the tool call that asked it", () => {
    const asked = { step: "a", attempt: 1, question: "Which?", askedAt: "t", questionId: "q1" };
    const asks = (question: string): RunEvent => ({
      type: "tool-call",
      step: "a",
      tool: "ask_operator",
      args: { question },
      result: "r",
    });
    const [section] = feed([
      started("a"),
      { type: "question-asked", ...asked },
      { type: "question-answered", ...asked, answer: "That.", outcome: "answered", waitedMs: 1 },
      asks("Which?"),
      { ...asks(""), refused: true } as RunEvent,
    ]);
    expect(section!.items.map((i) => i.kind)).toEqual(["question", "call"]);
  });
});

describe("foldCalls", () => {
  const ok = (name: string, type: FeedCall["type"] = "tool"): FeedCall => ({
    kind: "call",
    n: 1,
    type,
    name,
    failed: false,
  });
  const row = (...names: string[]) =>
    names.map((name, i): FeedCall => ({ ...ok(name), n: i + 1, failed: name === "failed" }));
  const names = (folded: ReturnType<typeof foldCalls>) =>
    folded.map((i) => (i.kind === "calls" ? i.calls.map((c) => c.name) : (i as FeedCall).name));

  it("folds three or more calls in a row, and leaves a failed one in view", () => {
    expect(names(foldCalls(row("a", "b", "c", "failed", "d", "e")))).toEqual([["a", "b", "c"], "failed", "d", "e"]);
  });

  it("does not fold calls together across a reply that is shown as the Output instead", () => {
    const [a, b, , c, d, e] = row("a", "b", "gone", "c", "d", "e");
    expect(names(foldCalls([a!, b!, c!, d!, e!]))).toEqual(["a", "b", ["c", "d", "e"]]);
  });

  it("counts tools and skills apart", () => {
    expect(callsLabel([ok("a"), ok("b"), ok("s", "skill")])).toBe("Used 2 tools, loaded 1 skill");
    expect(callsLabel([ok("s", "skill"), ok("t", "skill")])).toBe("Loaded 2 skills");
  });
});

describe("wayTaken", () => {
  const workflow = (handsOn?: string[]) =>
    WorkflowSchema.parse({
      name: "W",
      steps: [
        {
          id: "review",
          instruction: "Review.",
          model: "m",
          decidedBy: "pass",
          output: {
            fields: [
              { name: "pass", type: "yes-no", required: true },
              { name: "draft", type: "text" },
            ],
          },
        },
        { id: "fix", instruction: "Fix.", model: "m" },
        { id: "done", instruction: "Done.", model: "m" },
      ],
      transitions: [
        { from: "review", to: "fix", when: ["no"], ...(handsOn ? { handsOn } : {}) },
        { from: "review", to: "done", when: ["yes"] },
      ],
    });
  const sections = feed([
    started("review"),
    { type: "step-output", step: "review", output: JSON.stringify({ pass: false, draft: "D" }) },
    started("fix"),
  ]);
  const said = (w: ReturnType<typeof workflow> | null) => wayTaken(w, sections, 0);

  it("says where the Run went, the value that took it there and what was handed on", () => {
    expect(said(workflow())).toBe("Went to fix because pass is no. Its whole Output was handed on.");
    expect(said(workflow(["draft"]))).toBe("Went to fix because pass is no. Handed on: draft.");
    expect(said(workflow([]))).toBe("Went to fix because pass is no. None of its Output was handed on.");
  });

  it("says nothing before the next Step starts, of a Step that does not branch, or without the Workflow", () => {
    expect(wayTaken(workflow(), sections.slice(0, 1), 0)).toBeUndefined();
    expect(wayTaken(workflow(), sections, 1)).toBeUndefined();
    expect(said(null)).toBeUndefined();
  });
});

describe("Parallel Paths in the Run panel", () => {
  const waits = (step: string): RunEvent => ({
    type: "run-paused",
    kind: "approval",
    step,
    output: "out",
    reason: "r",
    othersGoOn: true,
  });
  const stands = (events: RunEvent[]) => feed(events).map((s) => [s.key, s.status, s.open]);

  it("says where a nested repository is that a path changed and that stands beside another's", () => {
    const events: RunEvent[] = [started("d"), { type: "kept-aside", step: "d", path: "lib", from: "c", at: "lib~c" }];
    expect(content(feed(events)[0]!)).toEqual([
      {
        kind: "note",
        text: "git can't merge the repository lib. What the path from c made of it is in the folder lib~c of the Run's worktree.",
      },
    ]);
  });

  it("keeps every working visit open, and closes one with its Output only once another starts after it", () => {
    const going = [started("a"), output("a"), started("b"), started("c")];
    expect(stands(going)).toEqual([
      ["a:1", "succeeded", false],
      ["b:1", "running", true],
      ["c:1", "running", true],
    ]);
    expect(stands([...going, output("b")])[1]).toEqual(["b:1", "succeeded", true]);
    expect(stands([...going, output("b"), started("b2")]).slice(1)).toEqual([
      ["b:1", "succeeded", false],
      ["c:1", "running", true],
      ["b2:1", "running", true],
    ]);
  });

  it("keeps a visit open that waits, or is sent back once the others stop, whatever starts meanwhile", () => {
    const waiting = [started("b"), started("c"), output("b"), waits("b"), output("c"), started("c2")];
    expect(stands(waiting)[0]).toEqual(["b:1", "waiting", true]);
    const decided = (decision: "approved" | "rejected"): RunEvent => ({
      type: "approval-decided",
      step: "b",
      decision,
      held: true,
      ...(decision === "rejected" ? { comment: "Shorter" } : {}),
    });
    expect(stands([...waiting, decided("rejected")])[0]).toEqual(["b:1", "waiting", true]);
    expect(stands([...waiting, decided("approved")])[0]).toEqual(["b:1", "succeeded", false]);
    const note = (events: RunEvent[]) => content(feed(events)[0]!).at(-1);
    expect(note([...waiting, decided("rejected")])).toEqual({
      kind: "note",
      text: "Rejected (takes effect later): Shorter",
    });
    expect(note([...waiting, decided("rejected"), { type: "decision-applied", step: "b" }])).toEqual({
      kind: "note",
      text: "Rejected: Shorter",
    });
  });

  it("goes on streaming the reasoning of one path while another waits", () => {
    const thinking = [started("b"), started("c"), thinks("c", "Hm"), output("b")];
    const streaming = (events: RunEvent[]) => content(feed(events)[1]!);
    expect(streaming([...thinking, waits("b")])).toEqual([{ kind: "reasoning", text: "Hm", streaming: true }]);
  });

  it("says which paths a Step started, why, and what each was handed", () => {
    const step = (id: string, more: object = {}) => ({ id, instruction: "Do it.", model: "m", ...more });
    const parts = (more: object, handsOn?: string[]) =>
      WorkflowSchema.parse({
        name: "W",
        steps: [step("a", more), step("b"), step("c"), step("d")],
        transitions: [
          { from: "a", to: "b", when: ["x"], ...(handsOn ? { handsOn } : {}) },
          { from: "a", to: "c", when: ["y"] },
          { from: "b", to: "d" },
          { from: "c", to: "d" },
        ],
      });
    const all = feed([started("a"), says("a", "out"), output("a"), started("c"), started("b")]);
    expect(wayTaken(parts({}), all, 0)).toBe("Started b and c together.");
    const picks = {
      decidedBy: "pick",
      output: {
        fields: [
          { name: "pick", type: "choices", options: ["x", "y"] },
          { name: "brief", type: "text" },
        ],
      },
    };
    const given = JSON.stringify({ pick: ["x", "y"], brief: "B" });
    const picked = feed([started("a"), { type: "step-output", step: "a", output: given }, started("c"), started("b")]);
    expect(wayTaken(parts(picks, ["brief"]), picked, 0)).toBe(
      "Started b and c together because pick is x, y. Handed on to b: brief. Its whole Output was handed on to c.",
    );
  });
});

describe("where an event of the Run is shown", () => {
  /** What is there, as a person sees it: the visit, and the item's own text. */
  const shownAt = (events: RunEvent[], event: number) => {
    const sections = runFeed(reduceRun(events));
    const place = placeOfEvent(sections, event);
    if (!place) return undefined;
    const section = sections.find((s) => s.key === place.key)!;
    if (place.item === undefined) return section.name;
    if (place.item === "output") return `${section.name}: Output ${section.output}`;
    const item = section.items.find((i) => i.n === place.item)!;
    return `${section.name}: ${"text" in item ? item.text : "name" in item ? item.name : item.question}`;
  };
  const tool = (name: string): RunEvent => ({ type: "tool-call", step: "a", tool: name, args: {}, result: "r" });
  const events: RunEvent[] = [
    { type: "run-started" }, // 0
    { type: "step-started", step: "a" }, // 1
    { type: "turn", step: "a", turn: 1 }, // 2
    { type: "activity", step: "a", text: "Let me " }, // 3
    { type: "reasoning", step: "a", text: "Never saved, so it has no number." },
    { type: "activity", step: "a", text: "look." }, // 4
    tool("read"), // 5
    { type: "turn", step: "a", turn: 2 }, // 6
    { type: "turn", step: "a", turn: 3 }, // 7
    tool("shell"), // 8
    { type: "turn-ended", step: "a" }, // 9
    { type: "step-output", step: "a", output: '{"x":1}' }, // 10
    { type: "run-paused", step: "a", reason: "approve", kind: "approval", output: '{"x":1}', to: "b" }, // 11
    { type: "approval-decided", step: "a", decision: "rejected", comment: "Again" }, // 12
    { type: "activity", step: "a", text: "Same." }, // 13
    { type: "step-output", step: "a", output: "Same." }, // 14
    { type: "step-started", step: "b" }, // 15
    { type: "turn", step: "b", turn: 1 }, // 16
    { type: "step-started", step: "a" }, // 17
    { type: "run-finished", status: "cancelled" }, // 18
  ];

  it.each([
    [3, "a: Let me "],
    [4, "a: look."],
    [5, "a: read"],
    [8, "a: shell"],
    [12, "a: Rejected: Again"],
    [13, "a: Same."],
    [14, "a: Same."],
  ])("is its own line for event %i", (event, shown) => expect(shownAt(events, event)).toBe(shown));

  it.each([
    ["a Turn is what it said or did first", 2, "a: Let me "],
    ["a Turn that shows nothing is what came before it", 6, "a: read"],
    ["the end of a Turn is the last thing it did", 9, "a: shell"],
    ["a pause is what was decided there", 11, "a: Rejected: Again"],
    ["a Turn of a visit that shows nothing is the visit", 16, "b"],
    ["the start of a visit is the visit", 1, "a"],
    ["the start of a later visit is that visit", 17, "a (visit 2)"],
    ["what comes before the first Step is the first visit", 0, "a"],
    ["the end of the Run is the last visit", 18, "a (visit 2)"],
  ])("%s", (_, event, shown) => expect(shownAt(events, event)).toBe(shown));

  it("is the Output when it is shown as that, and for the reply that is left out for it", () => {
    const fields: RunEvent[] = [
      { type: "step-started", step: "a" },
      { type: "activity", step: "a", text: '{"x":1}' },
      { type: "step-output", step: "a", output: '{ "x": 1 }' },
      { type: "run-paused", step: "a", reason: "approve", kind: "approval", output: '{ "x": 1 }' },
    ];
    for (const event of [1, 2, 3]) expect(shownAt(fields, event)).toBe('a: Output { "x": 1 }');
  });

  it("is a question for the call that asked it and for its answer", () => {
    const at = "2026-01-01T00:00:00Z";
    const asked: RunEvent[] = [
      { type: "step-started", step: "a" },
      { type: "question-asked", step: "a", attempt: 1, question: "Which?", askedAt: at },
      {
        type: "question-answered",
        step: "a",
        attempt: 1,
        question: "Which?",
        answer: "2",
        outcome: "answered",
        askedAt: at,
        waitedMs: 5,
      },
      { type: "tool-call", step: "a", tool: "ask_operator", args: { question: "Which?" }, result: "2" },
    ];
    for (const event of [1, 2, 3]) expect(shownAt(asked, event)).toBe("a: Which?");
  });

  it("is its own question for each call, when the same was asked more than once", () => {
    const at = "2026-01-01T00:00:00Z";
    const q = { step: "a", attempt: 1, question: "Which?", askedAt: at };
    const ask = (questionId: string): RunEvent => ({ type: "question-asked", ...q, questionId });
    const close = (questionId: string, answer: string): RunEvent => ({
      type: "question-answered",
      ...q,
      questionId,
      answer,
      outcome: "answered",
      waitedMs: 5,
    });
    const called = (result: string): RunEvent => ({
      type: "tool-call",
      step: "a",
      tool: "ask_operator",
      args: { question: " Which? " },
      result,
    });
    const answerAt = (events: RunEvent[], event: number) => {
      const sections = runFeed(reduceRun(events));
      const { item } = placeOfEvent(sections, event)!;
      const found = sections[0]!.items.find((i) => i.n === item)!;
      return "answer" in found ? found.answer : found;
    };
    const start: RunEvent = { type: "step-started", step: "a" };
    const inTurn = [start, ask("1"), close("1", "x"), called("x"), ask("2"), close("2", "y"), called("y")];
    expect([3, 6].map((e) => answerAt(inTurn, e))).toEqual(["x", "y"]);
    // Both open at once, and the later one answered first.
    const crossed = [start, ask("1"), ask("2"), close("2", "y"), called("y"), close("1", "x"), called("x")];
    expect([4, 6].map((e) => answerAt(crossed, e))).toEqual(["y", "x"]);
  });

  it("is nowhere in a Run without a visit", () => {
    expect(shownAt([{ type: "run-started" }], 0)).toBeUndefined();
  });
});
