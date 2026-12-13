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

const ON_OPENAI = `
name: W
steps:
  - { id: a, instruction: Do it., model: { provider: openai, name: m } }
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
      rule: "unusable-model-profile",
      step: "a",
      modelProfile: "Anthropic · m",
      reason:
        "Set ANTHROPIC_API_KEY in the environment or the Workspace's .env file, or use claude-code to run on a Claude subscription",
      message: `Step "a" uses Model Profile "Anthropic · m", which can't be used: Set ANTHROPIC_API_KEY in the environment or the Workspace's .env file, or use claude-code to run on a Claude subscription`,
    },
  ]);
});

it("names the Model Profile and the key at startRun when the key is missing", async () => {
  await open(ON_OPENAI, {});
  const error = await engine.startRun("w", {}).catch((e) => e);
  expect(error).toMatchObject({ code: "model-profile-unusable" });
  expect(error.message).toContain('Model Profile "OpenAI · m": Set OPENAI_API_KEY');
});

it("is valid once the key is set", async () => {
  await open(ON_OPENAI, { OPENAI_API_KEY: "k" });
  expect((await engine.workflows())[0].valid).toBe(true);
});
