import { writeFileSync } from "node:fs";
import { join } from "node:path";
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
  expect(step).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1, turns: 1 });
  expect(step.costUsd).toBeCloseTo(0.0105, 6); // 1000*3/1e6 + 500*15/1e6
  expect(step.latencyMs).toBeGreaterThanOrEqual(0);
  expect(record.measurements.total).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1 });
  expect(record.measurements.total.costUsd).toBeCloseTo(0.0105, 6);

  const stored = await engine.getRun(record.id);
  expect(stored?.measurements).toEqual(record.measurements);
});

it("reads Run records written before Turns were measured as 0 Turns", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;
  const file = join(ws.dir, ".telemachus/runs", `${record.id}.json`);
  writeFileSync(
    file,
    JSON.stringify(record, (key, value) => (key === "turns" || key === "estimatedCostUsd" ? undefined : value)),
  );

  const stored = await engine.getRun(record.id);
  expect(stored?.measurements.steps.write.turns).toBe(0);
  expect(stored?.measurements.total.turns).toBe(0);
  expect(stored?.measurements.total.estimatedCostUsd).toBe(0);
  expect(stored?.events.find((e) => e.type === "step-measured")).toMatchObject({ measure: { turns: 0 } });
  const { runs } = await engine.performance();
  expect(runs[0].total.turns).toBe(0);
  expect(runs[0].steps.write.turns).toBe(0);
});

it("reads Run records written before Operator Questions were measured as 0 questions and 0 ms waited", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;
  const file = join(ws.dir, ".telemachus/runs", `${record.id}.json`);
  writeFileSync(
    file,
    JSON.stringify(record, (key, value) => (key === "questions" || key === "waitedMs" ? undefined : value)),
  );
  const stored = await engine.getRun(record.id);
  expect(stored?.measurements.steps.write).toMatchObject({ questions: 0, waitedMs: 0 });
  expect(stored?.measurements.total).toMatchObject({ questions: 0, waitedMs: 0 });
  expect(stored?.events.find((e) => e.type === "step-measured")).toMatchObject({
    measure: { questions: 0, waitedMs: 0 },
  });
  const { runs, workflows } = await engine.performance();
  expect(runs[0].total.questions).toBe(0);
  expect(workflows[0].versions[0].mean.waitedMs).toBe(0);
});
