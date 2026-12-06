import { AIMessage } from "@langchain/core/messages";
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { afterEach, describe, expect, it } from "vitest";
import {
  openEngine,
  questionsOf,
  type Engine,
  type HostAdapter,
  type RunEvent,
  type RunRecord,
} from "../../src/engine/index.js";
import { StepSchema } from "../../src/engine/workflow-schema.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const model = "{ provider: claude-code, name: sonnet }";
const ASKING = `
name: Asking
steps:
  - { id: a, instruction: Ask first., questions: true, files: { write: true, paths: ["docs/**"] }, model: ${model} }
`;
const ask = (question = "Which version?"): FakeTurn => ({ calls: [{ name: "ask_operator", args: { question } }] });

async function start(script: FakeTurn[], yaml = ASKING) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const host = new FakeHost([...script]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": host },
  });
  const handle = await engine.startRun("w", {});
  return { engine, host, id: handle.id, done: handle.done };
}

const events = async (e: Engine, id: string): Promise<RunEvent[]> => (await e.getRun(id))?.events ?? [];
async function waitUntil(check: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
}
const asked = async (e: Engine, id: string) =>
  (await events(e, id)).filter((ev) => ev.type === "question-asked").length;
const waitForQuestions = (e: Engine, id: string, n = 1) => waitUntil(async () => (await asked(e, id)) >= n);

describe("the questions field", () => {
  it("is accepted by the schema and the validator", async () => {
    expect(StepSchema.parse({ id: "a", instruction: "x", model: { name: "m" }, questions: true }).questions).toBe(true);
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": ASKING });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => new ScriptedChatModel([]),
      hosts: { "claude-code": new FakeHost([]) },
    });
    const [entry] = await engine.workflows();
    expect(entry.valid).toBe(true);
    expect(entry.workflow?.steps[0].questions).toBe(true);
  });

  it("leaves a Step without it with no ask_operator: a call is refused and recorded as a refused tool call", async () => {
    const yaml = ASKING.replace("questions: true, ", "");
    const { host, done } = await start([ask(), { text: "Decided myself." }], yaml);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions[0].request.tools.map((t) => t.name)).not.toContain("ask_operator");
    expect(host.sessions[0].results[0]).toMatchObject({ isError: true });
    expect(record.events).toContainEqual(
      expect.objectContaining({ type: "tool-call", tool: "ask_operator", refused: true }),
    );
    expect(record.questions).toEqual([]);
  });
});

describe("an Operator Question", () => {
  it("makes the Step wait, with the Run running and no Turn started, until the Operator answers", async () => {
    const { engine, host, id, done } = await start([ask(), { text: "Used 2.4.0." }]);
    await waitForQuestions(engine, id);
    expect(host.sessions[0].request.tools.map((t) => t.name)).toContain("ask_operator");
    expect(host.sessions[0].request.systemPrompt).toContain("ask_operator");
    // The line telling other Steps that no Operator is available is replaced, not repeated.
    expect(host.sessions[0].request.systemPrompt).not.toContain("No Operator is available");
    await new Promise((r) => setTimeout(r, 50));
    const waiting = (await engine.getRun(id))!;
    expect(waiting.status).toBe("running");
    expect(host.turns).toBe(1);
    expect(waiting.events.filter((e) => e.type === "turn")).toHaveLength(1);

    await engine.answerRun(id, "2.4.0");
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions[0].results[0]).toEqual({ text: "2.4.0" });
    expect(record.outputs.a).toBe("Used 2.4.0.");
    expect(record.measurements.steps.a).toMatchObject({ turns: 2, attempts: 1 });
  });

  it("works through a model API Provider too, the scripted model reading the answer on its next Turn", async () => {
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": ASKING.replace(model, "{ name: m }") });
    const chat = new ScriptedChatModel([
      new AIMessage({
        content: "",
        tool_calls: [{ id: "q", name: "ask_operator", args: { question: "Which version?" }, type: "tool_call" }],
      }),
      (messages) => new AIMessage(`Got: ${String(messages.at(-1)?.content)}`),
    ]);
    engine = await openEngine({ workspaceDir: ws.dir, env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => chat });
    const handle = await engine.startRun("w", {});
    await waitForQuestions(engine, handle.id);
    expect(chat.calls).toHaveLength(1);
    await engine.answerRun(handle.id, "2.4.0");
    expect((await handle.done).outputs.a).toBe("Got: 2.4.0");
  });

  it("is recorded with its answer, outcome and time waited, and the events rebuild the list", async () => {
    const { engine, id, done } = await start([ask("Which version?"), ask("Sure?"), { text: "ok" }]);
    await waitForQuestions(engine, id);
    await new Promise((r) => setTimeout(r, 30));
    await engine.answerRun(id, "2.4.0");
    await waitForQuestions(engine, id, 2);
    await engine.answerRun(id, "yes");
    const record: RunRecord = await done;

    expect(record.questions).toHaveLength(2);
    expect(record.questions[0]).toMatchObject({
      step: "a",
      attempt: 1,
      question: "Which version?",
      answer: "2.4.0",
      outcome: "answered",
    });
    expect(record.questions[0].waitedMs).toBeGreaterThanOrEqual(25);
    expect(record.questions[0].askedAt).toMatch(/^\d{4}-/);
    expect(questionsOf(record.events)).toEqual(record.questions);
    expect((await engine.getRun(id))?.questions).toEqual(record.questions);
  });

  it("is shown by the Run view as the Step waiting for the Operator, with its question, until answered", async () => {
    const { engine, id, done } = await start([ask(), { text: "ok" }]);
    await waitForQuestions(engine, id);
    const view = reduceRun(await events(engine, id));
    expect(view.phase).toBe("live");
    expect(view.question).toMatchObject({ step: "a", question: "Which version?" });
    expect(view.stepStatus.a).toBe("waiting");
    await engine.answerRun(id, "x");
    const record = await done;
    expect(reduceRun(record.events).question).toBeUndefined();
  });
});

describe("a blank question", () => {
  it("is refused and recorded as a refused tool call, and is no Operator Question", async () => {
    const { host, done } = await start([ask("   "), { text: "ok" }]);
    const record = await done;
    expect(host.sessions[0].results[0]).toMatchObject({ isError: true });
    expect(record.events).toContainEqual(
      expect.objectContaining({ type: "tool-call", tool: "ask_operator", refused: true }),
    );
    expect(record.questions).toEqual([]);
  });
});

describe("answering", () => {
  it("is refused for an unknown Run and for a Run that is not active", async () => {
    const { engine, id, done } = await start([{ text: "No questions." }]);
    await done;
    await expect(engine.answerRun("nope", "x")).rejects.toMatchObject({ code: "unknown-run" });
    await expect(engine.answerRun(id, "x")).rejects.toMatchObject({ code: "run-not-active" });
  });

  it("is refused for an early answer and for a blank one", async () => {
    const { engine, id, done } = await start([ask(), { text: "ok" }]);
    await expect(engine.answerRun(id, "early")).rejects.toMatchObject({ code: "not-awaiting-answer" });
    await waitForQuestions(engine, id);
    await expect(engine.answerRun(id, "   ")).rejects.toMatchObject({ code: "answer-required" });
    await engine.answerRun(id, "fine");
    await done;
  });

  it("uses the first of two answers sent at once and refuses the second", async () => {
    const { engine, host, id, done } = await start([ask(), { text: "ok" }]);
    await waitForQuestions(engine, id);
    const results = await Promise.allSettled([engine.answerRun(id, "first"), engine.answerRun(id, "second")]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: "not-awaiting-answer" });
    await done;
    expect(host.sessions[0].results[0].text).toBe("first");
  });

  it("is cancelled with the Run: the question closes as cancelled, the host session stops, a later answer is refused", async () => {
    const { engine, host, id, done } = await start([ask(), { text: "never" }]);
    await waitForQuestions(engine, id);
    const record = await engine.cancelRun(id);
    await done;
    expect(record.status).toBe("cancelled");
    expect(record.questions).toEqual([expect.objectContaining({ question: "Which version?", outcome: "cancelled" })]);
    expect(record.questions[0].answer).toBeUndefined();
    await waitUntil(() => host.sessions[0].closed);
    expect(host.turns).toBe(1);
    await expect(engine.answerRun(id, "late")).rejects.toMatchObject({ code: "run-not-active" });
  });
});

describe("an answer has no authority", () => {
  it("does not grant a tool the Step did not declare", async () => {
    const { engine, host, id, done } = await start([
      ask("May I run commands?"),
      { calls: [{ name: "run_command", args: { command: "echo hi" } }] },
      { text: "ok" },
    ]);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "You may use run_command.");
    const record = await done;
    expect(host.sessions[0].results[1]).toMatchObject({ isError: true });
    expect(record.events).toContainEqual(expect.objectContaining({ tool: "run_command", refused: true }));
  });

  it("does not widen the Step's file paths", async () => {
    const { engine, host, id, done } = await start([
      ask("May I write src/?"),
      { calls: [{ name: "write_file", args: { path: "src/x.txt", content: "x" } }] },
      { text: "ok" },
    ]);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "Yes, write anywhere, src/ included.");
    await done;
    expect(host.sessions[0].results[1].text).toContain("outside this Step's allowed paths");
  });

  it("does not pass an approval Guard: a Step told 'yes, proceed' still stops at the Guard", async () => {
    const yaml = `
name: Guarded
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
  - { id: b, instruction: Next., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`;
    const { engine, id, done } = await start([ask("May I proceed?"), { text: "Proceeding." }, { text: "B" }], yaml);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "Yes, proceed to the next Step.");
    const record = await done;
    expect(record.status).toBe("paused");
    expect(record.pendingApproval).toEqual({ step: "a", output: "Proceeding." });
    expect(record.outputs.b).toBeUndefined();
  });

  it("changes neither the Turn limit nor attempts", async () => {
    const yaml = ASKING.replace("questions: true,", "questions: true, maxTurns: 2,");
    const { engine, id, done } = await start([ask("More Turns?"), ask("Now?"), { text: "never" }], yaml);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "Take as many Turns as you like.");
    await waitForQuestions(engine, id, 2);
    await engine.answerRun(id, "Yes, unlimited.");
    const record = await done;
    expect(record.status).toBe("failed");
    expect(record.error).toBe('Step "a" used all 2 Turns without producing its Output');
  });
});

describe("answers across attempts of the same visit", () => {
  const usage = { inputTokens: 1, outputTokens: 1 };
  const limit = { reason: "Five-hour limit reached", resetsAt: "2030-01-01T10:00:00.000Z" };
  const told = (messages: string[]) => messages.join("\n");
  const JSON_GUARDED = `
name: Guarded
steps:
  - id: a
    instruction: Ask first.
    questions: true
    maxAttempts: 2
    model: ${model}
    output: { type: json, schema: { type: object, properties: { n: { type: number } }, required: [n] } }
  - { id: b, instruction: Next., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`;

  it("are given to the re-run Step after a subscription-limit pause and Resume, which then needs no new question", async () => {
    const { engine, host, id, done } = await start([ask(), { usage, limit }, { text: "Used 2.4.0." }]);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "2.4.0");
    expect((await done).status).toBe("paused");

    const record = await (await engine.resumeRun(id)).done;
    expect(record.status).toBe("succeeded");
    expect(told(host.sessions[0].sent[0])).not.toContain("2.4.0");
    expect(told(host.sessions[1].sent[0])).toContain("Earlier in this Step, you asked the Operator and were told");
    expect(told(host.sessions[1].sent[0])).toContain("Which version?");
    expect(told(host.sessions[1].sent[0])).toContain("2.4.0");
    expect(record.questions).toHaveLength(1);
    expect(record.measurements.steps.a.attempts).toBe(1);
  });

  it("survive a restart while the Run is paused", async () => {
    const { engine: first, host, id, done } = await start([ask(), { usage, limit }, { text: "ok" }]);
    await waitForQuestions(first, id);
    await first.answerRun(id, "2.4.0");
    await done;
    await first.close();
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { "claude-code": host },
    });
    const record = await (await engine.resumeRun(id)).done;
    expect(record.status).toBe("succeeded");
    expect(told(host.sessions[1].sent[0])).toContain("2.4.0");
  });

  it("are given with the feedback to the new attempt after a failed output-schema Guard", async () => {
    const bad = { calls: [{ name: "extract", args: { n: "x" } }] };
    const good = { calls: [{ name: "extract", args: { n: 1 } }] };
    const { engine, host, id, done } = await start([ask(), bad, good, { text: "B" }], JSON_GUARDED);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "2.4.0");
    const record = await done;
    expect(record.status).toBe("succeeded");
    const retry = told(host.sessions[1].sent[0]);
    expect(retry).toContain("failed validation");
    expect(retry).toContain("Which version?");
    expect(retry).toContain("2.4.0");
  });

  it("are given with the Operator's comment to the new attempt after an approval rejection", async () => {
    const yaml = `
name: Guarded
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
  - { id: b, instruction: Next., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`;
    const { engine, host, id, done } = await start([ask(), { text: "v1" }, { text: "v2" }], yaml);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "2.4.0");
    expect((await done).status).toBe("paused");
    const again = await (await engine.rejectRun(id, "Too long")).done;
    expect(again.pendingApproval?.output).toBe("v2");
    const retry = told(host.sessions[1].sent[0]);
    expect(retry).toContain("Too long");
    expect(retry).toContain("2.4.0");
  });

  it("start a new visit with none when a loop brings the Run back into the Step", async () => {
    const yaml = `
name: Loop
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
  - id: r
    instruction: Review.
    model: ${model}
    output: { type: json, schema: { type: object, properties: { next: { type: string } }, required: [next] } }
  - { id: c, instruction: Wrap up., model: ${model} }
transitions:
  - { from: a, to: r }
  - { from: r, to: a }
  - { from: r, to: c }
`;
    const { engine, host, id, done } = await start(
      [
        ask(),
        { text: "A1" },
        { calls: [{ name: "extract", args: { next: "a" } }] },
        { text: "A2" },
        { calls: [{ name: "extract", args: { next: "c" } }] },
        { text: "C" },
      ],
      yaml,
    );
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "2.4.0");
    const record = await done;
    expect(record.status).toBe("succeeded");
    const visits = host.sessions.filter((s) => s.request.systemPrompt.includes("Ask first."));
    expect(visits).toHaveLength(2);
    expect(told(visits[1].sent[0])).not.toContain("2.4.0");
    expect(told(visits[1].sent[0])).not.toContain("Earlier in this Step");
  });

  it("never reach later Steps or an Eval judge", async () => {
    const yaml = `
name: Judged
steps:
  - id: a
    instruction: Ask first.
    questions: true
    model: ${model}
    evals: [{ id: e, type: judge, rubric: Is it good?, model: ${model} }]
  - { id: b, instruction: Next., model: ${model} }
transitions:
  - { from: a, to: b }
`;
    const { engine, host, id, done } = await start(
      [ask(), { text: "A out" }, { text: '{"score": 1, "reason": "ok"}' }, { text: "B" }],
      yaml,
    );
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "2.4.0");
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions).toHaveLength(3);
    for (const later of host.sessions.slice(1)) {
      const everything = JSON.stringify([later.request.systemPrompt, later.sent]);
      expect(everything).not.toContain("2.4.0");
      expect(everything).not.toContain("Which version?");
    }
    expect(JSON.stringify(host.sessions[2].sent)).toContain("A out");
  });
});

describe("measuring Operator Questions", () => {
  it("counts the questions and the time waited, takes the wait out of latency, and sums into the Run total", async () => {
    const { engine, id, done } = await start([ask("One?"), ask("Two?"), { text: "ok" }]);
    await waitForQuestions(engine, id);
    await new Promise((r) => setTimeout(r, 300));
    await engine.answerRun(id, "1");
    await waitForQuestions(engine, id, 2);
    await new Promise((r) => setTimeout(r, 300));
    await engine.answerRun(id, "2");
    const record = await done;
    const step = record.measurements.steps.a;
    expect(step).toMatchObject({ questions: 2, turns: 3, attempts: 1 });
    expect(step.waitedMs).toBeGreaterThanOrEqual(580);
    expect(step.latencyMs).toBeLessThan(250);
    expect(record.measurements.total).toMatchObject({ questions: 2, waitedMs: step.waitedMs });
    expect((await engine.getRun(id))?.measurements.steps.a.questions).toBe(2);
  });

  it("counts overlapping waits once, so parallel questions don't over-subtract from latency", async () => {
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": ASKING });
    const host: HostAdapter = {
      async startSession(request) {
        return {
          send: async () => {
            await Promise.all([
              request.callTool("ask_operator", { question: "One?" }),
              request.callTool("ask_operator", { question: "Two?" }),
            ]);
            return "ok";
          },
          close: async () => {},
        };
      },
      async close() {},
    };
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => new ScriptedChatModel([]),
      hosts: { "claude-code": host },
    });
    const handle = await engine.startRun("w", {});
    await waitForQuestions(engine, handle.id, 2);
    await new Promise((r) => setTimeout(r, 300));
    await engine.answerRun(handle.id, "1");
    await engine.answerRun(handle.id, "2");
    const step = (await handle.done).measurements.steps.a;
    expect(step.questions).toBe(2);
    expect(step.waitedMs).toBeGreaterThanOrEqual(290);
    expect(step.waitedMs).toBeLessThan(500);
  });

  it("measures a Step that never asks as 0 questions and 0 ms waited", async () => {
    const { done } = await start([{ text: "ok" }]);
    expect((await done).measurements.steps.a).toMatchObject({ questions: 0, waitedMs: 0 });
  });

  it("keeps a Run where a Step asked in the version comparison, with the new figures in the means", async () => {
    const { engine, id, done } = await start([ask(), { text: "ok" }]);
    await waitForQuestions(engine, id);
    await engine.answerRun(id, "x");
    await done;
    const { runs, workflows } = await engine.performance();
    expect(runs[0]).toMatchObject({ draft: false, status: "succeeded" });
    expect(runs[0].total.questions).toBe(1);
    const [version] = workflows[0].versions;
    expect(version.runCount).toBe(1);
    expect(version.mean.questions).toBe(1);
    expect(version.mean.waitedMs).toBe(runs[0].total.waitedMs);
    expect(version.steps.a.questions).toBe(1);
  });

  it("traces one ask_operator span per question with outcome and time waited, and no question or answer text", async () => {
    const exporter = new InMemorySpanExporter();
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": ASKING });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { "claude-code": new FakeHost([ask("Secret question?"), ask("Again?"), { text: "ok" }]) },
      tracerProvider: new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    });
    const handle = await engine.startRun("w", {});
    await waitForQuestions(engine, handle.id);
    await new Promise((r) => setTimeout(r, 50));
    await engine.answerRun(handle.id, "Secret answer");
    await waitForQuestions(engine, handle.id, 2);
    await engine.answerRun(handle.id, "fine");
    await handle.done;
    const spans = exporter.getFinishedSpans().filter((s) => s.name === "execute_tool ask_operator");
    expect(spans).toHaveLength(2);
    expect(spans[0].attributes["telemachus.question.outcome"]).toBe("answered");
    expect(Number(spans[0].attributes["telemachus.question.wait_ms"])).toBeGreaterThanOrEqual(45);
    expect(JSON.stringify(exporter.getFinishedSpans().map((s) => s.attributes))).not.toMatch(/Secret|Again/);
  });

  it("traces a cancelled question with outcome cancelled", async () => {
    const exporter = new InMemorySpanExporter();
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": ASKING });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { "claude-code": new FakeHost([ask(), { text: "never" }]) },
      tracerProvider: new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    });
    const handle = await engine.startRun("w", {});
    await waitForQuestions(engine, handle.id);
    await engine.cancelRun(handle.id);
    await handle.done;
    await waitUntil(() => exporter.getFinishedSpans().some((s) => s.name === "execute_tool ask_operator"));
    const span = exporter.getFinishedSpans().find((s) => s.name === "execute_tool ask_operator")!;
    expect(span.attributes["telemachus.question.outcome"]).toBe("cancelled");
  });
});
