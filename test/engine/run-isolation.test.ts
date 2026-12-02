import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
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

async function setup(script: () => ScriptedChatModel) {
  ws = createFixtureWorkspace({ "README.md": "hello\n", ".telemachus/workflows/work.yaml": WORKFLOW });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => script(),
  });
}

it("gives every Run its own worktree and telemachus/run-<id> branch, leaving the Operator's working copy unchanged", async () => {
  const engine = await setup(() => new ScriptedChatModel([new AIMessage("done")]));
  const headBefore = git(ws.dir, "rev-parse", "HEAD");
  const branchesBefore = git(ws.dir, "branch", "--format=%(refname:short)");

  const run = await engine.startRun("work", {});
  const record = await run.done;

  expect(record.status).toBe("succeeded");
  expect(record.branch).toBe(`telemachus/run-${run.id}`);
  expect(git(ws.dir, "branch", "--format=%(refname:short)").split("\n").sort()).toEqual(
    [...branchesBefore.split("\n"), record.branch].sort(),
  );
  expect(existsSync(join(ws.dir, record.worktree!, "README.md"))).toBe(true);
  expect(git(ws.dir, "rev-parse", "HEAD")).toBe(headBefore);
  expect(git(ws.dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
  expect(git(ws.dir, "status", "--porcelain")).toBe("");
});

const WRITER = `
name: Writer
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
`;

/** A model that writes the Run Input to notes.txt, so two Runs fight over the same path. */
const writerModel = () =>
  new ScriptedChatModel([
    (messages) => {
      const text = /text: (.*)/.exec(String(messages.at(-1)!.content))![1];
      return new AIMessage({
        content: "",
        tool_calls: [
          { id: "c", name: "write_file", args: { path: "notes.txt", content: text + "\n" }, type: "tool_call" },
        ],
      });
    },
    new AIMessage("done"),
  ]);

async function writerEngine() {
  ws = createFixtureWorkspace({ "README.md": "hello\n", ".telemachus/workflows/writer.yaml": WRITER });
  return openEngine({ workspaceDir: ws.dir, env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: writerModel });
}

it("lets two Runs of the same Workflow run at once without interfering, and shows each Run's diff", async () => {
  const engine = await writerEngine();
  const [a, b] = await Promise.all([
    engine.startRun("writer", { text: "alpha" }),
    engine.startRun("writer", { text: "beta" }),
  ]);
  const [ra, rb] = await Promise.all([a.done, b.done]);

  expect([ra.status, rb.status]).toEqual(["succeeded", "succeeded"]);
  expect(ra.worktree).not.toBe(rb.worktree);
  const diffA = await engine.runDiff(a.id);
  const diffB = await engine.runDiff(b.id);
  expect(diffA).toContain("+alpha");
  expect(diffA).not.toContain("beta");
  expect(diffB).toContain("+beta");
  expect(diffB).not.toContain("alpha");
  expect(existsSync(join(ws.dir, "notes.txt"))).toBe(false);
  expect(git(ws.dir, "status", "--porcelain")).toBe("");
});

it("discards a Run's branch and worktree on request, and nothing else", async () => {
  const engine = await writerEngine();
  const keep = await engine.startRun("writer", { text: "keep" });
  const drop = await engine.startRun("writer", { text: "drop" });
  const dropped = await drop.done;
  await keep.done;

  await engine.discardRun(drop.id);

  const branches = git(ws.dir, "branch", "--format=%(refname:short)").split("\n");
  expect(branches).not.toContain(dropped.branch);
  expect(branches).toContain(`telemachus/run-${keep.id}`);
  expect(existsSync(join(ws.dir, dropped.worktree!))).toBe(false);
  expect((await engine.getRun(drop.id))?.discarded).toBe(true);
  await expect(engine.runDiff(drop.id)).rejects.toMatchObject({ code: "run-discarded" });
  expect(await engine.runDiff(keep.id)).toContain("+keep");
});

it("refuses to discard a Run that is still running", async () => {
  const engine = await writerEngine();
  const run = await engine.startRun("writer", { text: "x" });
  await expect(engine.discardRun(run.id)).rejects.toMatchObject({ code: "run-active" });
  await run.done;
});

it("never merges or pushes: remotes, the main branch and other branches are untouched", async () => {
  const engine = await writerEngine();
  const remote = mkdtempSync(join(tmpdir(), "telemachus-remote-"));
  git(remote, "init", "--bare", "-b", "main");
  git(ws.dir, "remote", "add", "origin", remote);
  git(ws.dir, "push", "-q", "origin", "main");
  git(ws.dir, "branch", "feature");
  const refs = () =>
    git(
      ws.dir,
      "for-each-ref",
      "--format=%(refname) %(objectname)",
      "refs/heads/main",
      "refs/heads/feature",
      "refs/remotes",
    );
  const remoteRefs = () => git(remote, "for-each-ref", "--format=%(refname) %(objectname)");
  const before = { local: refs(), remote: remoteRefs() };

  const run = await engine.startRun("writer", { text: "x" });
  await run.done;
  await engine.discardRun(run.id);

  expect({ local: refs(), remote: remoteRefs() }).toEqual(before);
  rmSync(remote, { recursive: true, force: true });
});
