import { AIMessage } from "@langchain/core/messages";
import { InMemorySpanExporter, BasicTracerProvider, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { Telemetry } from "../../src/engine/telemetry.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const WORKFLOW = `
name: Summarise
steps:
  - id: write
    instruction: Write a short summary.
    model: { name: test-model }
`;

function make(tracerProvider?: BasicTracerProvider) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/summarise.yaml": WORKFLOW });
  const model = new ScriptedChatModel([
    new AIMessage({ content: "Done.", usage_metadata: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } }),
  ]);
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
    tracerProvider,
  });
}

it("emits GenAI spans for the Run, the Step and the model call, nested", async () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  const engine = await make(provider);
  const record = await (await engine.startRun("summarise", {})).done;

  const spans = exporter.getFinishedSpans();
  const byName = (prefix: string) => spans.find((s) => s.name.startsWith(prefix))!;
  const run = byName("invoke_workflow");
  const step = byName("invoke_agent");
  const chat = byName("chat");

  expect(run.name).toBe("invoke_workflow Summarise");
  expect(run.attributes).toMatchObject({ "gen_ai.operation.name": "invoke_workflow", "telemachus.run.id": record.id });
  expect(step.name).toBe("invoke_agent write");
  expect(step.parentSpanContext?.spanId).toBe(run.spanContext().spanId);
  expect(step.attributes).toMatchObject({
    "gen_ai.operation.name": "invoke_agent",
    "gen_ai.agent.name": "write",
    "gen_ai.conversation.id": record.id,
    "telemachus.step.id": "write",
    "telemachus.attempt": 1,
    "telemachus.turns": 1,
    "gen_ai.usage.input_tokens": 10,
    "gen_ai.usage.output_tokens": 4,
  });
  expect(chat.name).toBe("chat test-model");
  expect(chat.parentSpanContext?.spanId).toBe(step.spanContext().spanId);
  expect(chat.attributes).toMatchObject({
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": "anthropic",
    "gen_ai.request.model": "test-model",
    "gen_ai.usage.input_tokens": 10,
    "gen_ai.usage.output_tokens": 4,
  });
});

it("wraps a tool call in an execute_tool span under its Step", async () => {
  const exporter = new InMemorySpanExporter();
  const telemetry = new Telemetry(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
  const step = telemetry.stepSpan(telemetry.runSpan({ id: "r", workflowName: "W", workflowId: "w" }), {
    runId: "r",
    id: "s",
    attempt: 1,
  });
  await expect(
    telemetry.toolCall(step, { name: "search", id: "call-1" }, async () => {
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");
  const tool = exporter.getFinishedSpans().find((s) => s.name === "execute_tool search")!;
  expect(tool.attributes).toMatchObject({
    "gen_ai.operation.name": "execute_tool",
    "gen_ai.tool.name": "search",
    "gen_ai.tool.call.id": "call-1",
    "error.type": "Error",
  });
  expect(tool.parentSpanContext?.spanId).toBe(step.spanContext().spanId);
});

it("runs and measures unchanged with no tracing backend configured", async () => {
  const engine = await make();
  const record = await (await engine.startRun("summarise", {})).done;
  expect(record.status).toBe("succeeded");
  expect(record.measurements.total.inputTokens).toBe(10);
});
