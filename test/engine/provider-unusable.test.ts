import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const WITH_EVAL = `
name: Judged
steps:
  - id: a
    instruction: Do it.
    model: { provider: ollama, name: m }
    evals:
      - { id: tidy, type: judge, rubric: Is it tidy?, model: { provider: openai, name: judge } }
`;

async function open(yaml: string, env: Record<string, string>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  engine = await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]), env });
}

it("shows a Workflow whose API Provider has no key as invalid, with the catalog's reason", async () => {
  await open("name: W\nsteps:\n  - { id: a, instruction: x, model: { provider: anthropic, name: m } }\n", {});
  const [entry] = await engine.workflows();
  expect(entry.valid).toBe(false);
  expect(entry.issues).toEqual([
    {
      rule: "provider-unusable",
      step: "a",
      message: `Step "a" uses Provider "anthropic": Set ANTHROPIC_API_KEY in the environment or the Workspace's .env file, or use claude-code to run on a Claude subscription`,
    },
  ]);
});

it("names the Eval and its own Provider when the Eval's key is missing, both on the Workflow and at startRun", async () => {
  await open(WITH_EVAL, {});
  const [entry] = await engine.workflows();
  expect(entry.issues).toEqual([
    {
      rule: "provider-unusable",
      step: "a",
      message: `Eval "tidy" of Step "a" uses Provider "openai": Set OPENAI_API_KEY in the environment or the Workspace's .env file`,
    },
  ]);
  const error = await engine.startRun("w", {}).catch((e) => e);
  expect(error).toMatchObject({ code: "missing-key", problems: ["OPENAI_API_KEY"] });
  expect(error.message).toContain('Eval "tidy" of Step "a" uses openai');
  expect(error.message).not.toContain("uses ollama");
});

it("is valid once the key is set", async () => {
  await open(WITH_EVAL, { OPENAI_API_KEY: "k" });
  expect((await engine.workflows())[0].valid).toBe(true);
});
