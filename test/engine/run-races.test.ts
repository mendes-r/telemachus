import type * as Fs from "node:fs/promises";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it, vi } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

// The races are between memory and disk, so the disk is what is slowed down.
const disk = vi.hoisted(() => ({
  /** Awaited before a Run record is written. */
  beforeWrite: async (_record: string) => {},
  /** Awaited after a Run record has been read, before the reader gets it. */
  afterRead: async () => {},
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof Fs>();
  return {
    ...real,
    writeFile: async (...args: Parameters<typeof real.writeFile>) => {
      if (String(args[0]).endsWith(".tmp")) await disk.beforeWrite(String(args[1]));
      return real.writeFile(...args);
    },
    readFile: async (...args: Parameters<typeof real.readFile>) => {
      const read = await real.readFile(...args);
      if (/[\\/]runs[\\/][\w-]+\.json$/.test(String(args[0]))) await disk.afterRead();
      return read;
    },
  };
});

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine.idle();
  disk.beforeWrite = async () => {};
  disk.afterRead = async () => {};
  ws.cleanup();
});

async function setup() {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/a.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  });
  const model = new ScriptedChatModel([new AIMessage("Draft v1"), new AIMessage("published")]);
  engine = await openEngine({ workspaceDir: ws.dir, env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => model });
}

/** Holds back the saving of a Run with `status` until released: the Run reads as stopped but is still in flight. */
function holdSave(status: "paused" | "running") {
  const next = disk.beforeWrite;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let reached!: () => void;
  const saving = new Promise<void>((resolve) => (reached = resolve));
  disk.beforeWrite = async (record) => {
    if ((JSON.parse(record) as { status: string }).status !== status) return next(record);
    reached();
    await held;
  };
  return { saving, release };
}

it("a Run that pauses while the Run list is being read is listed as paused", async () => {
  await setup();
  const { saving, release } = holdSave("paused");
  const handle = await engine.startRun("a", {});
  await saving;
  disk.afterRead = async () => {
    disk.afterRead = async () => {};
    release();
    await handle.done;
  };

  expect((await engine.listRuns()).map((r) => r.status)).toEqual(["paused"]);
});

it("a cancel that arrives while the paused Run is being saved cancels it", async () => {
  await setup();
  const { saving, release } = holdSave("paused");
  const handle = await engine.startRun("a", {});
  await saving;
  const cancelling = engine.cancelRun(handle.id);
  release();

  expect((await cancelling).status).toBe("cancelled");
  expect((await engine.getRun(handle.id))?.status).toBe("cancelled");
});

it("an approval that arrives while the paused Run is being saved resumes it, and it stays followable", async () => {
  await setup();
  const { saving, release } = holdSave("paused");
  const handle = await engine.startRun("a", {});
  await saving;
  const resuming = holdSave("running");
  const approving = engine.approveRun(handle.id);
  setTimeout(release, 300);
  const resumed = await approving;
  await handle.done;

  await resuming.saving;
  const seen: string[] = [];
  await engine.subscribe(handle.id, (e) => seen.push(e.type));
  resuming.release();
  await resumed.done;
  expect(seen.at(-1)).toBe("run-finished");
});
