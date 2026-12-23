import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import {
  ASKING_PARAGRAPH,
  NO_OPERATOR_LINE,
  NO_OPERATOR_TEXT,
  OperatorQuestions,
} from "../../src/engine/operator-questions.js";
import { questionsOf, type RunEvent } from "../../src/engine/index.js";
import { Telemetry } from "../../src/engine/telemetry.js";
import { reduceRun } from "../../src/ui/run-model.js";

/** One Run's questions with a clock the test moves and ids that count up. */
function setup(options: { answering?: boolean } = {}) {
  const events: RunEvent[] = [];
  const abort = new AbortController();
  let time = 1_000_000;
  let n = 0;
  const questions = new OperatorQuestions({
    emit: (e) => events.push(e),
    answering: options.answering ?? true,
    signal: abort.signal,
    now: () => time,
    wallClock: () => new Date(Date.parse("2026-01-01T10:00:00.000Z") + time - 1_000_000),
    newId: () => `q${++n}`,
  });
  return {
    questions,
    events,
    abort,
    pass: (ms: number) => void (time += ms),
    attempt: (step = "a", attemptNo = 1, earlier: { question: string; answer: string }[] = []) =>
      questions.forAttempt({ step, attempt: attemptNo, earlier }),
  };
}
const ask = (tool: { run(args: unknown): Promise<{ text: string; isError?: boolean }> }, question = "Which?") =>
  tool.run({ question });
const closed = (events: RunEvent[]) => questionsOf(events);

describe("asking", () => {
  it("waits until answered, then gives the answer as the result, with the time waited from the clock", async () => {
    const t = setup();
    const { tool, finish } = t.attempt();
    const result = ask(tool, "Which version?");
    expect(t.events).toEqual([
      expect.objectContaining({ type: "question-asked", question: "Which version?", questionId: "q1" }),
    ]);
    t.pass(250);
    expect(t.questions.answer("2.4.0")).toBe(true);
    expect(await result).toEqual({ text: "2.4.0" });
    expect(closed(t.events)).toEqual([
      expect.objectContaining({
        step: "a",
        attempt: 1,
        question: "Which version?",
        answer: "2.4.0",
        outcome: "answered",
        waitedMs: 250,
        questionId: "q1",
      }),
    ]);
    expect(finish()).toEqual({
      answers: [{ question: "Which version?", answer: "2.4.0" }],
      questions: 1,
      waitedMs: 250,
    });
  });

  it("answers the oldest waiting question first, and a second answer sent at once finds nothing", async () => {
    const t = setup();
    const { tool } = t.attempt();
    const first = ask(tool, "One?");
    const second = ask(tool, "Two?");
    expect(t.questions.answer("1")).toBe(true);
    expect((await first).text).toBe("1");
    expect(t.questions.answer("2")).toBe(true);
    expect((await second).text).toBe("2");
    expect(t.questions.answer("3")).toBe(false);
  });

  it("refuses a blank question without counting it or announcing it", async () => {
    const t = setup();
    const { tool, finish } = t.attempt();
    expect(await ask(tool, "   ")).toMatchObject({ isError: true });
    expect(t.events).toEqual([expect.objectContaining({ type: "tool-call", tool: "ask_operator", refused: true })]);
    expect(finish()).toMatchObject({ questions: 0, waitedMs: 0 });
  });

  it("offers a tool named ask_operator that takes a question, and the prompt texts name it", () => {
    const { tool } = setup().attempt();
    expect(tool.name).toBe("ask_operator");
    expect(tool.inputSchema).toMatchObject({ properties: { question: { type: "string" } }, required: ["question"] });
    expect(ASKING_PARAGRAPH).toContain("ask_operator");
    expect(NO_OPERATOR_LINE).toContain("No Operator is available");
  });

  it("gives each question its own id, announced and closed with the same one", async () => {
    const t = setup();
    const { tool } = t.attempt();
    const a = ask(tool, "One?");
    const b = ask(tool, "Two?");
    t.questions.answer("x");
    t.questions.answer("y");
    await Promise.all([a, b]);
    const ids = (type: string) => t.events.flatMap((e) => (e.type === type && "questionId" in e ? [e.questionId] : []));
    expect(ids("question-asked")).toEqual(["q1", "q2"]);
    expect(ids("question-answered")).toEqual(["q1", "q2"]);
  });
});

it("says when each call started, a blank or refused one included", async () => {
  const t = setup();
  const { tool } = t.attempt();
  await ask(tool, " ");
  const waiting = ask(tool);
  t.pass(60_000);
  await t.questions.setAnswering(false, async () => {});
  await waiting;
  await ask(tool, "Again?");
  const calls = t.events.filter((e) => e.type === "tool-call");
  expect(calls.map((c) => [c.refused ?? false, c.startedAt])).toEqual([
    [true, "2026-01-01T10:00:00.000Z"],
    [false, "2026-01-01T10:00:00.000Z"],
    [true, "2026-01-01T10:01:00.000Z"],
  ]);
  // A refused call takes no time: it comes with its end, which is its start. The Run gives the others theirs.
  expect(calls.map((c) => c.at)).toEqual(["2026-01-01T10:00:00.000Z", undefined, "2026-01-01T10:01:00.000Z"]);
});

describe("measuring", () => {
  it("adds up the wait of each question when they are asked one after another", async () => {
    const t = setup();
    const { tool, finish } = t.attempt();
    const one = ask(tool, "One?");
    t.pass(300);
    t.questions.answer("1");
    await one;
    const two = ask(tool, "Two?");
    t.pass(200);
    t.questions.answer("2");
    await two;
    expect(finish()).toMatchObject({ questions: 2, waitedMs: 500 });
    expect(closed(t.events).map((q) => q.waitedMs)).toEqual([300, 200]);
  });

  it("counts overlapping waits once: the union of the waits, while each question keeps its own wait", async () => {
    const t = setup();
    const { tool, finish } = t.attempt();
    const one = ask(tool, "One?");
    t.pass(100);
    const two = ask(tool, "Two?"); // asked while One? still waits
    t.pass(100);
    t.questions.answer("1"); // One? waited 200
    await one;
    t.pass(50);
    t.questions.answer("2"); // Two? waited 150
    await two;
    expect(closed(t.events).map((q) => q.waitedMs)).toEqual([200, 150]);
    expect(finish()).toMatchObject({ questions: 2, waitedMs: 250 });
  });

  it("measures an attempt that never asked as no questions and no time", () => {
    expect(setup().attempt().finish()).toEqual({ answers: [], questions: 0, waitedMs: 0 });
  });

  it("counts a question cancelled while waiting, with the time it waited", async () => {
    const t = setup();
    const { tool, finish } = t.attempt();
    const result = ask(tool);
    t.pass(80);
    t.questions.cancel();
    await expect(result).rejects.toThrow("cancelled");
    expect(closed(t.events)).toEqual([expect.objectContaining({ outcome: "cancelled", waitedMs: 80 })]);
    expect(finish()).toEqual({ answers: [], questions: 1, waitedMs: 80 });
  });
});

describe("closing questions", () => {
  it("closes every waiting question as cancelled when the Run is aborted, and a later answer finds nothing", async () => {
    const t = setup();
    const { tool } = t.attempt();
    const result = ask(tool);
    t.abort.abort();
    await expect(result).rejects.toThrow();
    expect(t.questions.answer("late")).toBe(false);
  });
});

describe("not answering", () => {
  it("replies at once with 'decide for yourself', recorded as no-operator with no time waited", async () => {
    const t = setup({ answering: false });
    const { tool, finish } = t.attempt();
    const result = await ask(tool);
    expect(result.text).toBe(NO_OPERATOR_TEXT);
    expect(result.isError).toBeFalsy();
    expect(closed(t.events)).toEqual([expect.objectContaining({ outcome: "no-operator", waitedMs: 0 })]);
    // A reply that is no answer is not kept for later attempts.
    expect(finish()).toEqual({ answers: [], questions: 1, waitedMs: 0 });
    expect(reduceRun(t.events).question).toBeUndefined();
  });

  it("refuses a second ask in the same attempt, counted and recorded as refused; a new attempt may ask again", async () => {
    const t = setup({ answering: false });
    const first = t.attempt("a", 1);
    await ask(first.tool, "one");
    const refused = await ask(first.tool, "two");
    expect(refused.isError).toBe(true);
    // The Operator may have switched answering back on by now, so the text must not say they are not answering.
    expect(refused.text).toContain("closed for the rest of this attempt");
    expect(refused.text).not.toContain("not answering");
    expect(first.finish().questions).toBe(2);
    const second = t.attempt("a", 2);
    expect((await ask(second.tool, "three")).isError).toBeFalsy();
    expect(closed(t.events).map((q) => [q.question, q.outcome])).toEqual([
      ["one", "no-operator"],
      ["two", "refused"],
      ["three", "no-operator"],
    ]);
  });

  it("answers a waiting question with no-operator the moment the switch is flipped, after saving the change", async () => {
    const t = setup();
    const { tool } = t.attempt();
    const result = ask(tool);
    const order: string[] = [];
    await t.questions.setAnswering(false, async () => void order.push(`saved after ${t.events.at(-1)?.type}`));
    expect(order).toEqual(["saved after answering-changed"]);
    expect(await result).toMatchObject({ text: NO_OPERATOR_TEXT });
    expect(t.events.map((e) => e.type)).toEqual([
      "question-asked",
      "answering-changed",
      "question-answered",
      "tool-call",
    ]);
    expect(t.questions.answering).toBe(false);
  });

  it("can be switched back on: later questions wait again", async () => {
    const t = setup({ answering: false });
    await t.questions.setAnswering(true, async () => {});
    const { tool } = t.attempt();
    const result = ask(tool);
    expect(t.questions.answer("yes")).toBe(true);
    expect((await result).text).toBe("yes");
  });

  it("says nothing when the switch is already where it is asked to go", async () => {
    const t = setup();
    let saved = 0;
    await t.questions.setAnswering(true, async () => void saved++);
    expect(saved).toBe(0);
    expect(t.events).toEqual([]);
  });
});

describe("kept answers", () => {
  it("hands back the earlier answers with this attempt's answered questions after them", async () => {
    const t = setup();
    const { tool, finish } = t.attempt("a", 2, [{ question: "Old?", answer: "yes" }]);
    const result = ask(tool, "New?");
    t.questions.answer("no");
    await result;
    expect(finish().answers).toEqual([
      { question: "Old?", answer: "yes" },
      { question: "New?", answer: "no" },
    ]);
  });
});

describe("tracing", () => {
  it("traces one span per question with only the outcome and the time waited, never the text", async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = new Telemetry(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
    const t = setup();
    const runSpan = telemetry.runSpan({ id: "r", workflowName: "w", workflowId: "w" });
    const span = telemetry.stepSpan(runSpan, { runId: "r", id: "a", attempt: 1 });
    const { tool } = t.questions.forAttempt({ step: "a", attempt: 1, earlier: [], trace: { telemetry, span } });
    const result = ask(tool, "Secret question?");
    t.pass(120);
    t.questions.answer("Secret answer");
    await result;
    const spans = exporter.getFinishedSpans().filter((s) => s.name === "execute_tool ask_operator");
    expect(spans).toHaveLength(1);
    expect(spans[0].attributes["telemachus.question.outcome"]).toBe("answered");
    expect(spans[0].attributes["telemachus.question.wait_ms"]).toBe(120);
    expect(JSON.stringify(exporter.getFinishedSpans().map((s) => s.attributes))).not.toMatch(/Secret/);
  });

  it("traces a cancelled question with outcome cancelled", async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = new Telemetry(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
    const t = setup();
    const runSpan = telemetry.runSpan({ id: "r", workflowName: "w", workflowId: "w" });
    const span = telemetry.stepSpan(runSpan, { runId: "r", id: "a", attempt: 1 });
    const { tool } = t.questions.forAttempt({ step: "a", attempt: 1, earlier: [], trace: { telemetry, span } });
    const result = ask(tool);
    t.questions.cancel();
    await result.catch(() => {});
    const [done] = exporter.getFinishedSpans().filter((s) => s.name === "execute_tool ask_operator");
    expect(done.attributes["telemachus.question.outcome"]).toBe("cancelled");
  });
});

describe("clocks", () => {
  const run = async (options: { now?: () => number; wallClock?: () => Date }) => {
    const events: RunEvent[] = [];
    const questions = new OperatorQuestions({
      emit: (e) => events.push(e),
      answering: true,
      signal: new AbortController().signal,
      ...options,
    });
    const { tool, finish } = questions.forAttempt({ step: "a", attempt: 1, earlier: [] });
    const result = ask(tool);
    questions.answer("x");
    await result;
    return { events, finish };
  };

  it("takes askedAt from the wall clock, not from the monotonic clock that measures waits", async () => {
    const { events } = await run({ now: () => 0, wallClock: () => new Date("2026-03-04T05:06:07.000Z") });
    expect(closed(events)).toEqual([expect.objectContaining({ askedAt: "2026-03-04T05:06:07.000Z", waitedMs: 0 })]);
  });

  it("reads the clock once at the start and once at the end, so the question's wait and the Step's wait agree", async () => {
    let readings = 0;
    // Each reading is 7 ms after the last: a second reading for the same event would show as a different wait.
    const { events, finish } = await run({ now: () => 7 * readings++ });
    expect(readings).toBe(2);
    expect(closed(events)[0].waitedMs).toBe(7);
    expect(finish().waitedMs).toBe(7);
  });

  it("measures with a monotonic clock and stamps with the system time by default", async () => {
    const { events } = await run({});
    const [q] = closed(events);
    expect(q.waitedMs).toBeGreaterThanOrEqual(0);
    expect(new Date(q.askedAt).getFullYear()).toBeGreaterThanOrEqual(2026);
  });
});
