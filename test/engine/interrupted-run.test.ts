import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

/** Opens an engine over a Workspace holding one Run record that says it is running. */
async function openOver(owner: { pid?: number }) {
  ws = createFixtureWorkspace({});
  const dir = join(ws.dir, ".telemachus/runs");
  mkdirSync(dir, { recursive: true });
  const record = {
    id: "left-behind",
    workflowId: "w",
    workflowName: "W",
    status: "running",
    startedAt: "2026-01-01T00:00:00.000Z",
    inputs: {},
    events: [{ type: "run-started" }, { type: "step-started", step: "a" }],
    outputs: {},
    measurements: { total: {}, steps: {} },
    approvals: [],
    questions: [],
    ...owner,
  };
  writeFileSync(join(dir, "left-behind.json"), JSON.stringify(record));
  engine = await openEngine({ workspaceDir: ws.dir, env: {}, chatModelFactory: () => new ScriptedChatModel([]) });
  return {
    run: (await engine.getRun("left-behind"))!,
    stored: () => JSON.parse(readFileSync(join(dir, "left-behind.json"), "utf8")) as RunRecord,
  };
}

it.each([
  ["no owner on record", {}],
  ["an owner that is gone", { pid: 2 ** 30 }],
])("fails a Run left running with %s, so it can be deleted", async (_, owner) => {
  const { run, stored } = await openOver(owner);

  expect(run.status).toBe("failed");
  expect(run.error).toBe("Telemachus stopped while this Run was going");
  expect(stored().events.at(-1)).toMatchObject({ type: "run-finished", status: "failed", foundStopped: true });
  await engine.deleteRun("left-behind");
  expect(await engine.listRuns()).toEqual([]);
});

it("leaves a Run alone while another process is still driving it", async () => {
  const { run } = await openOver({ pid: process.ppid });
  expect(run.status).toBe("running");
});
