import { AIMessage } from "@langchain/core/messages";
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const WORKFLOW = `
name: Summarise
steps:
  - id: write
    instruction: Write a short summary.
    model: { name: writer }
    evals:
      - id: concise
        type: judge
        rubric: Is the summary concise?
        model: { name: judge }
  - id: polish
    instruction: Polish it.
    model: { name: writer }
transitions:
  - { from: write, to: polish }
`;

function setup(judgeReplies: (AIMessage | Error)[], workflow = WORKFLOW) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/summarise.yaml": workflow });
  const writer = new ScriptedChatModel([new AIMessage("A summary."), new AIMessage("Polished.")]);
  const judge = new ScriptedChatModel(
    judgeReplies.map((r) =>
      r instanceof Error
        ? () => {
            throw r;
          }
        : r,
    ),
  );
  const engine = openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => (spec.model === "judge" ? judge : writer),
  });
  return { engine, judge };
}

it("scores a Step with an LLM judge and records the score with the Run", async () => {
  const { engine, judge } = setup([new AIMessage('{"score": 0.8, "reason": "Short and clear."}')]);
  const record = await (await (await engine).startRun("summarise", {})).done;

  expect(record.status).toBe("succeeded");
  expect(record.scores.write).toEqual([{ id: "concise", score: 0.8, reason: "Short and clear." }]);
  const prompt = judge.calls[0].messages.map((m) => String(m.content)).join("\n");
  expect(prompt).toContain("Is the summary concise?");
  expect(prompt).toContain("A summary.");
  expect(record.events).toContainEqual({ type: "step-scored", step: "write", result: record.scores.write[0] });
});

it("records an Eval that cannot run as an error and still completes the Run", async () => {
  const { engine } = setup([new Error("judge unavailable")]);
  const record = await (await (await engine).startRun("summarise", {})).done;

  expect(record.status).toBe("succeeded");
  expect(record.outputs.polish).toBe("Polished.");
  expect(record.scores.write).toEqual([{ id: "concise", error: "judge unavailable" }]);
});

it("records an unparseable judge verdict as an error", async () => {
  const { engine } = setup([new AIMessage("pretty good I think")]);
  const record = await (await (await engine).startRun("summarise", {})).done;

  expect(record.status).toBe("succeeded");
  expect(record.scores.write[0]).toMatchObject({ id: "concise", error: expect.stringContaining("no JSON verdict") });
  expect(record.scores.write[0].score).toBeUndefined();
});

it("takes the same path whatever the scores are", async () => {
  const path = async (reply: AIMessage) => {
    const { engine } = setup([reply]);
    const record = await (await (await engine).startRun("summarise", {})).done;
    ws.cleanup();
    return record.events.filter((e) => e.type === "step-started").map((e) => (e as { step: string }).step);
  };
  const high = await path(new AIMessage('{"score": 1, "reason": "great"}'));
  const low = await path(new AIMessage('{"score": 0, "reason": "awful"}'));
  expect(high).toEqual(["write", "polish"]);
  expect(low).toEqual(high);
});

it("emits each score as telemetry under its Step, and each failure as an error", async () => {
  const exporter = new InMemorySpanExporter();
  const tracerProvider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  const run = async (reply: AIMessage | Error) => {
    exporter.reset();
    ws = createFixtureWorkspace({ ".telemachus/workflows/summarise.yaml": WORKFLOW });
    const writer = new ScriptedChatModel([new AIMessage("A summary."), new AIMessage("Polished.")]);
    const judge = new ScriptedChatModel([
      reply instanceof Error
        ? () => {
            throw reply;
          }
        : reply,
    ]);
    const engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: (spec) => (spec.model === "judge" ? judge : writer),
      tracerProvider,
    });
    await (
      await engine.startRun("summarise", {})
    ).done;
    ws.cleanup();
    const spans = exporter.getFinishedSpans();
    return {
      step: spans.find((s) => s.name === "invoke_agent write")!,
      score: spans.find((s) => s.name === "evaluate concise")!,
    };
  };

  const ok = await run(new AIMessage('{"score": 0.8, "reason": "Short and clear."}'));
  expect(ok.score.attributes).toMatchObject({
    "gen_ai.evaluation.name": "concise",
    "gen_ai.evaluation.score.value": 0.8,
    "gen_ai.evaluation.explanation": "Short and clear.",
    "telemachus.step.id": "write",
  });
  expect(ok.score.parentSpanContext?.spanId).toBe(ok.step.spanContext().spanId);

  const bad = await run(new Error("judge unavailable"));
  expect(bad.score.attributes).toMatchObject({ "gen_ai.evaluation.name": "concise", "error.type": "Error" });
});

it("rejects a Workflow whose judge Eval has no rubric", async () => {
  const bad = WORKFLOW.replace("        rubric: Is the summary concise?\n", "");
  const { engine } = setup([], bad);
  const entry = (await (await engine).workflows()).find((w) => w.id === "summarise");
  expect(entry).toMatchObject({ valid: false });
});
