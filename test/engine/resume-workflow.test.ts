import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const FILE = ".telemachus/workflows/a.yaml";
const workflow = (publish: string) => `
name: Approved
steps:
  - id: draft
    instruction: Draft it.
    model: { name: m-draft }
  - id: publish
    instruction: ${publish}
    model: { name: m-publish }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`;

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: ws.dir, stdio: "pipe" });
const edit = (source: string) => writeFileSync(join(ws.dir, FILE), source);
const say = (s: string) => new AIMessage(s);
const text = (m: ScriptedChatModel, i: number) => m.calls[i].messages.map((x) => String(x.content)).join("\n");

let draft: ScriptedChatModel;
let publish: ScriptedChatModel;
function open(): Promise<Engine> {
  draft = new ScriptedChatModel([say("Draft v1"), say("Draft v2")]);
  publish = new ScriptedChatModel([say("published")]);
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => (spec.model === "m-draft" ? draft : publish),
  });
}
const pausedRun = async (engine: Engine) => (await engine.startRun("a", {})).done;

it("approving a Run of a committed Workflow Version ignores later edits to the file", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Publish it.") });
  const engine = await open();
  const paused = await pausedRun(engine);
  edit(workflow("Shred it."));
  git("add", "-A");
  git("commit", "-m", "reword");

  const record = await (await engine.approveRun(paused.id)).done;
  expect(record.status).toBe("succeeded");
  expect(text(publish, 0)).toContain("Publish it.");
  expect(text(publish, 0)).not.toContain("Shred it.");
});

const recordFile = (id: string) => join(ws.dir, ".telemachus/runs", `${id}.json`);
/** Rewrites a stored Run, to stand for one written by an earlier Telemachus or whose history is gone. */
function rewrite(id: string, change: (record: RunRecord) => void) {
  const record = JSON.parse(readFileSync(recordFile(id), "utf8")) as RunRecord;
  change(record);
  writeFileSync(recordFile(id), JSON.stringify(record));
}

it("rejecting and approving a Draft Run uses the snapshot, even when the file no longer parses", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Publish it.") });
  edit(workflow("Publish the draft."));
  const engine = await open();
  const paused = await pausedRun(engine);
  edit("not: [valid");

  const again = await (await engine.rejectRun(paused.id, "Too long")).done;
  expect(again.pendingApproval).toEqual({ step: "draft", output: "Draft v2" });
  const record = await (await engine.approveRun(paused.id)).done;
  expect(record.status).toBe("succeeded");
  expect(text(publish, 0)).toContain("Publish the draft.");
});

it("a Draft snapshot kept before a setting existed resumes with that setting's default", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Publish it.") });
  edit(workflow("Publish the draft."));
  const engine = await open();
  const paused = await pausedRun(engine);
  rewrite(paused.id, (r) => r.draftWorkflow!.steps.forEach((s) => delete (s as Partial<typeof s>).maxTurns));

  const record = await (await engine.approveRun(paused.id)).done;
  expect(record.error).toBeUndefined();
  expect(record.status).toBe("succeeded");
  expect(record.outputs.publish).toBe("published");
});

it("refuses a decision, with the reason, when the Run's Workflow can't be read back, leaving it to be cancelled", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Publish it.") });
  const engine = await open();
  const paused = await pausedRun(engine);
  rewrite(paused.id, (r) => (r.workflowVersion = "0123456789abcdef0123456789abcdef01234567"));

  const refusal = {
    code: "cannot-resume",
    message: expect.stringContaining("Workflow Version 0123456 is not in the Workspace's git history"),
  };
  expect(await engine.runWorkflow(paused.id)).toMatchObject({
    workflow: null,
    reason: "Workflow Version 0123456 is not in the Workspace's git history",
  });
  await expect(engine.approveRun(paused.id)).rejects.toMatchObject(refusal);
  await expect(engine.rejectRun(paused.id, "no")).rejects.toMatchObject(refusal);
  expect(await engine.getRun(paused.id)).toMatchObject({ status: "paused", pendingApproval: { step: "draft" } });
  expect((await engine.cancelRun(paused.id)).status).toBe("cancelled");
});

it("refuses a decision when a skill the Run's Workflow uses is gone, rather than running without it", async () => {
  ws = createFixtureWorkspace({
    [FILE]: workflow("Publish it.").replace(
      "model: { name: m-publish }",
      "model: { name: m-publish }\n    skills: { required: [house-style] }",
    ),
    ".claude/skills/house-style/SKILL.md": "---\nname: house-style\ndescription: Style.\n---\nBe brief.\n",
  });
  const engine = await open();
  const paused = await pausedRun(engine);
  rmSync(join(ws.dir, ".claude/skills/house-style"), { recursive: true });

  await expect(engine.approveRun(paused.id)).rejects.toMatchObject({
    code: "cannot-resume",
    message: expect.stringContaining('uses skill "house-style"'),
  });
  expect((await engine.getRun(paused.id))?.status).toBe("paused");
});
