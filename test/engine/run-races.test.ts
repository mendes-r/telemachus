import { AIMessage } from "@langchain/core/messages";
import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import type { Engine, RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

// Each test sets a hook on the file writes and reads of the Run store, to act in the instant between two of the
// engine's steps. Without a hook the file system behaves as usual.
const hooks: {
  beforeRunSaved?: (record: RunRecord) => void;
  afterRunsRead?: () => Promise<unknown>;
} = {};

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const isRunFile = (path: unknown) => /[/\\]\.telemachus[/\\]runs[/\\][\w-]+\.json$/.test(String(path));
  const isRunsDir = (path: unknown) => /[/\\]\.telemachus[/\\]runs$/.test(String(path));
  return {
    ...fs,
    // The Run store writes a temp file, then renames it onto the Run's own file.
    rename: async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
      if (hooks.beforeRunSaved && isRunFile(to))
        hooks.beforeRunSaved(JSON.parse(await fs.readFile(from, "utf8")) as RunRecord);
      return fs.rename(from, to);
    },
    // Before the first Run is saved there is no folder to read, and reading it throws: the hook runs either way.
    readdir: (async (...args: Parameters<typeof fs.readdir>) => {
      try {
        return await fs.readdir(...args);
      } finally {
        if (hooks.afterRunsRead && isRunsDir(args[0])) await hooks.afterRunsRead();
      }
    }) as typeof fs.readdir,
  };
});

// A setup file loads the Run store before this file's mock exists: a fresh engine, loaded after it, uses the mock.
vi.resetModules();
const { openEngine } = await import("../../src/engine/index.js");

let ws: FixtureWorkspace;
let engine: Engine | undefined;
// Wait until no Run is in flight, so cleanup does not race a final write.
afterEach(async () => {
  delete hooks.beforeRunSaved;
  delete hooks.afterRunsRead;
  await engine?.idle();
  engine = undefined;
  ws?.cleanup();
});

async function open(): Promise<Engine> {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/a.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft it., model: { name: m-draft } }
  - { id: publish, instruction: Publish it., model: { name: m-publish } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  });
  const models: Record<string, ScriptedChatModel> = {
    "m-draft": new ScriptedChatModel([new AIMessage("x")]),
    "m-publish": new ScriptedChatModel([]),
  };
  return (engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (s) => models[s.model],
  }));
}

it("a Run cancelled while its pause is being saved ends cancelled, not paused", async () => {
  const engine = await open();
  let cancelling: Promise<RunRecord> | undefined;
  // The Operator cancels as the paused Run writes its record, after the Run last looked for a cancel.
  hooks.beforeRunSaved = (record) => {
    if (record.status === "paused") cancelling ??= engine.cancelRun(record.id);
  };
  const { id, done } = await engine.startRun("a", {});
  await done;
  expect(cancelling).toBeDefined();
  expect((await cancelling!).status).toBe("cancelled");
  expect((await engine.getRun(id))?.status).toBe("cancelled");
  // The stored record says so too, as a restarted Telemachus reads it.
  const stored = JSON.parse(await readFile(`${ws.dir}/.telemachus/runs/${id}.json`, "utf8")) as RunRecord;
  expect(stored.events.at(-1)).toMatchObject({ type: "run-finished", status: "cancelled" });
});

it("the list of pending approvals names a Run that pauses while the stored Runs are being read", async () => {
  const engine = await open();
  const handle = await engine.startRun("a", {});
  // The stored Runs are read while the Run is going; it pauses, and leaves the live Runs, before the list is built.
  hooks.afterRunsRead = () => handle.done;
  expect(await engine.pendingApprovals()).toMatchObject([{ runId: handle.id, step: "draft", output: "x" }]);
});
