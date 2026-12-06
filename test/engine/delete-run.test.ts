import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

async function setup(transitions = "") {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": `
name: W
steps:
  - { id: a, instruction: A., model: { name: m } }
  - { id: b, instruction: B., model: { name: m } }
transitions:
  - { from: a, to: b${transitions} }
`,
  });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([new AIMessage("done"), new AIMessage("done")]),
  });
}

const branches = () => execFileSync("git", ["branch", "--format=%(refname:short)"], { cwd: ws.dir, encoding: "utf8" });

it("deletes a finished Run from history, keeping its branch", async () => {
  await setup();
  const run = await engine.startRun("w", {});
  const record = await run.done;

  const response = await createApp(engine).request(`/api/runs/${run.id}`, { method: "DELETE" });

  expect(response.status).toBe(200);
  expect(await engine.listRuns()).toEqual([]);
  expect(await engine.getRun(run.id)).toBeUndefined();
  expect(existsSync(join(ws.dir, record.worktree!))).toBe(false);
  expect(branches()).toContain(record.branch);
});

it("refuses to delete a Run that is still waiting, and one that does not exist", async () => {
  await setup(", guard: { type: operator-approval }");
  const run = await engine.startRun("w", {});
  await run.done;

  await expect(engine.deleteRun(run.id)).rejects.toMatchObject({ code: "run-active" });
  expect(await engine.listRuns()).toHaveLength(1);
  await expect(engine.deleteRun("nope")).rejects.toMatchObject({ code: "unknown-run" });
});
