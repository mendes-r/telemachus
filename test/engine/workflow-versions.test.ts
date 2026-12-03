import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

const WORKFLOW = `
name: Work
steps:
  - id: work
    instruction: Do the work.
    model: { name: m }
`;
const FILE = ".telemachus/workflows/work.yaml";

const engineFor = () =>
  openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([new AIMessage("done")]),
  });

it("records the commit of a committed Workflow file as the Run's Workflow Version", async () => {
  ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
  const engine = await engineFor();
  const record = await (await engine.startRun("work", {})).done;
  expect(record.workflowVersion).toBe(git(ws.dir, "rev-parse", "HEAD"));
  expect(record.draft).toBe(false);
});

it("records the last commit that touched the file, not the Workspace HEAD", async () => {
  ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
  const version = git(ws.dir, "rev-parse", "HEAD");
  writeFileSync(join(ws.dir, "other.txt"), "x");
  git(ws.dir, "add", "-A");
  git(ws.dir, "commit", "-m", "unrelated");
  const record = await (await (await engineFor()).startRun("work", {})).done;
  expect(record.workflowVersion).toBe(version);
});

it("marks a Run Draft, with no Workflow Version, when the Workflow file has uncommitted changes", async () => {
  ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
  writeFileSync(join(ws.dir, FILE), WORKFLOW + "# tweak\n");
  const record = await (await (await engineFor()).startRun("work", {})).done;
  expect(record.draft).toBe(true);
  expect(record.workflowVersion).toBeUndefined();
});

it("marks a never-committed Workflow file Draft", async () => {
  ws = createFixtureWorkspace({ "README.md": "x" });
  mkdirSync(join(ws.dir, ".telemachus/workflows"), { recursive: true });
  writeFileSync(join(ws.dir, FILE), WORKFLOW);
  const record = await (await (await engineFor()).startRun("work", {})).done;
  expect(record.draft).toBe(true);
  expect(record.workflowVersion).toBeUndefined();
});

it("keeps the Workflow Version and Draft flag in Run history", async () => {
  ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
  const engine = await engineFor();
  const record = await (await engine.startRun("work", {})).done;
  const [listed] = await engine.listRuns();
  expect(listed.workflowVersion).toBe(record.workflowVersion);
  expect(listed.draft).toBe(false);
});

const EDITED = `
name: Work
steps:
  - id: work
    instruction: Do the work carefully.
    model: { name: m }
`;

describe("a Run's Workflow as it was when the Run used it", () => {
  it("draws the Workflow of its Workflow Version, unchanged", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    const engine = await engineFor();
    const record = await (await engine.startRun("work", {})).done;
    expect(await engine.runWorkflow(record.id)).toMatchObject({
      workflow: { steps: [{ id: "work" }] },
      changedSince: false,
    });
  });

  it("draws the Workflow the Run used after the file is committed over, and says it changed", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    const engine = await engineFor();
    const record = await (await engine.startRun("work", {})).done;
    writeFileSync(join(ws.dir, FILE), EDITED);
    git(ws.dir, "add", "-A");
    git(ws.dir, "commit", "-m", "reword the work");
    expect(await engine.runWorkflow(record.id)).toMatchObject({
      workflow: { steps: [{ id: "work" }] },
      changedSince: true,
    });
  });

  it("draws the Workflow the Run used after the file is deleted, and says it changed", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    const engine = await engineFor();
    const record = await (await engine.startRun("work", {})).done;
    rmSync(join(ws.dir, FILE));
    git(ws.dir, "add", "-A");
    git(ws.dir, "commit", "-m", "remove work");
    expect(await engine.runWorkflow(record.id)).toMatchObject({
      workflow: { steps: [{ id: "work" }] },
      changedSince: true,
    });
  });

  it("snapshots a Draft Run's Workflow at start, since a Draft has no version to read back", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    writeFileSync(join(ws.dir, FILE), EDITED);
    const engine = await engineFor();
    const record = await (await engine.startRun("work", {})).done;
    expect(await engine.runWorkflow(record.id)).toMatchObject({
      workflow: { steps: [{ id: "work", instruction: "Do the work carefully." }] },
      changedSince: false,
    });
  });

  it("is undefined for a Run that does not exist", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    expect(await (await engineFor()).runWorkflow("no-such-run")).toBeUndefined();
  });
});
