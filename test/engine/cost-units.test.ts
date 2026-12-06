import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { cost } from "../../src/ui/format.js";
import { FakeHost } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const WORKFLOW = `
name: Mixed
steps:
  - { id: api, instruction: x, model: { name: m } }
  - { id: claude, instruction: x, model: { provider: claude-code, name: c } }
  - { id: pilot, instruction: x, model: { provider: copilot, name: p } }
transitions:
  - { from: api, to: claude }
  - { from: claude, to: pilot }
`;

const tokens = { inputTokens: 100, outputTokens: 0 };

async function open() {
  ws = createFixtureWorkspace({ ".telemachus/workflows/mixed.yaml": WORKFLOW });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    pricing: { m: { inputPerMTok: 4200, outputPerMTok: 0 } },
    chatModelFactory: () =>
      new ScriptedChatModel([
        new AIMessage({ content: "a", usage_metadata: { input_tokens: 100, output_tokens: 0, total_tokens: 100 } }),
      ]),
    hosts: {
      "claude-code": new FakeHost([{ text: "b", usage: { ...tokens, estimatedCostUsd: 1.1 } }]),
      copilot: new FakeHost([{ text: "c", usage: { ...tokens, credits: 37 } }]),
    },
  });
}

it("keeps each cost unit apart in the Run total and the per-Version means", async () => {
  await open();
  const run = await (await engine.startRun("mixed", {})).done;
  expect(cost(run.measurements.total)).toBe("$0.42 · ~$1.10 est. · 37 credits");

  const [version] = (await engine.performance()).workflows[0].versions;
  expect(cost(version.mean)).toBe("$0.42 · ~$1.10 est. · 37 credits");
  expect(cost(version.steps.api)).toBe("$0.42");
  expect(cost(version.steps.claude)).toBe("~$1.10 est.");
  expect(cost(version.steps.pilot)).toBe("37 credits");
});

it("reads a Run record from before cost had units, with USD only", async () => {
  await open();
  const old = { inputTokens: 1, outputTokens: 1, costUsd: 0.5, latencyMs: 1, attempts: 1 };
  mkdirSync(join(ws.dir, ".telemachus/runs"), { recursive: true });
  writeFileSync(
    join(ws.dir, ".telemachus/runs/old.json"),
    JSON.stringify({
      id: "old",
      workflowId: "mixed",
      workflowName: "Mixed",
      workflowVersion: "v0",
      startedAt: "2025-01-01T00:00:00.000Z",
      status: "succeeded",
      measurements: { steps: { api: old }, total: old },
      events: [{ type: "step-measured", step: "api", measure: old }],
      scores: {},
    }),
  );

  const { runs, workflows } = await engine.performance();
  expect(runs[0].total).toMatchObject({ costUsd: 0.5, estimatedCostUsd: 0, credits: 0 });
  expect(cost(runs[0].steps.api)).toBe("$0.50");
  expect(cost(workflows[0].versions[0].mean)).toBe("$0.50");
});
