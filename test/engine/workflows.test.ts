import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const KEY = { ANTHROPIC_API_KEY: "k" };
const open = () => openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]), env: KEY });

const GOOD = `
name: Summarise
inputs:
  - { name: topic, type: string, description: What to summarise }
  - { name: words, type: number }
steps:
  - id: write
    instruction: Write a summary.
    model: { name: claude-sonnet-4-5 }
`;

it("lists valid Workflows and reports problems for invalid ones", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/summarise.yaml": GOOD,
    ".telemachus/workflows/broken.yaml": "name: Broken\nsteps: []\n",
    ".telemachus/workflows/garbled.yaml": "name: [unclosed\n",
  });
  const list = await (await open()).workflows();
  expect(list.map((w) => w.id)).toEqual(["broken", "garbled", "summarise"]);
  const [broken, garbled, good] = list;
  expect(good).toMatchObject({
    id: "summarise",
    valid: true,
    workflow: {
      name: "Summarise",
      inputs: [
        { name: "topic", type: "string", description: "What to summarise" },
        { name: "words", type: "number" },
      ],
      steps: [{ id: "write", model: { provider: "anthropic", name: "claude-sonnet-4-5" } }],
    },
  });
  expect(broken.valid).toBe(false);
  expect(broken.problems?.length).toBeGreaterThan(0);
  expect(garbled.valid).toBe(false);
});

it("returns an empty list when the Workspace has no Workflows", async () => {
  ws = createFixtureWorkspace();
  expect(await (await open()).workflows()).toEqual([]);
});
