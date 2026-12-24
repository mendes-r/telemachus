import { afterEach, expect, it } from "vitest";
import { DemoModel } from "../demo/model.js";
import { openEngine, type Engine } from "../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "./support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

it("the demo's stand-in model tells the Designer it can't really answer, whatever is asked", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/model-profiles.yaml": "profiles:\n  - { name: any, provider: anthropic, model: anything }\n",
  });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "demo" },
    chatModelFactory: () => new DemoModel({}),
  });
  const { reply } = await engine.askGuide({
    model: "any",
    // Words the stand-in's Step rules look for must not set them off.
    messages: [{ role: "designer", text: "How do I REVIEW the draft?" }],
  });
  expect(reply).toContain("can't really answer");
});

it("the demo's stand-in model says that it can't make a Retrospective", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/model-profiles.yaml": "profiles:\n  - { name: any, provider: anthropic, model: anything }\n",
    ".telemachus/workflows/w.yaml": "name: W\nsteps:\n  - { id: a, instruction: GATHER the changes., model: any }\n",
  });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "demo" },
    chatModelFactory: () => new DemoModel({}),
  });
  const run = await engine.startRun("w", {});
  await run.done;
  const outcome = await (await engine.startRetrospective(run.id, { model: "any" })).done;
  expect(outcome).toMatchObject({ state: "failed", error: expect.stringContaining("can't make a Retrospective") });
});
