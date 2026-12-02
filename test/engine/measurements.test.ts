import { AIMessage } from "@langchain/core/messages";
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
    model: { name: test-model }
`;

async function setup() {
  ws = createFixtureWorkspace({ ".telemachus/workflows/summarise.yaml": WORKFLOW });
  const model = new ScriptedChatModel([
    new AIMessage({
      content: "The summary.",
      usage_metadata: { input_tokens: 1000, output_tokens: 500, total_tokens: 1500 },
    }),
  ]);
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
    pricing: { "test-model": { inputPerMTok: 3, outputPerMTok: 15 } },
  });
}

it("stores tokens, cost, latency and attempts per Step and summed per Run", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;

  const step = record.measurements.steps.write;
  expect(step).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1 });
  expect(step.costUsd).toBeCloseTo(0.0105, 6); // 1000*3/1e6 + 500*15/1e6
  expect(step.latencyMs).toBeGreaterThanOrEqual(0);
  expect(record.measurements.total).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1 });
  expect(record.measurements.total.costUsd).toBeCloseTo(0.0105, 6);

  const stored = await engine.getRun(record.id);
  expect(stored?.measurements).toEqual(record.measurements);
});
