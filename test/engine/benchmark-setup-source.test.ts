import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { benchmarkWorkspace, commit, git, measureOne, toolCall, WRITER } from "../support/benchmark-fixture.js";
import { createTrialRepository, trialDiff } from "../../src/engine/trial-repository.js";
import { WorkspaceGit } from "../../src/engine/workspace-git.js";
import { createFixtureWorkspace } from "../support/fixture-workspace.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const FILE = ".telemachus/workflows/writer.yaml";
const STYLED = `${WRITER.replace("{ name: m }", "m").trimEnd()}\n    skills: { required: [style], available: [] }\n`;
const skill = (body: string) => `---\nname: style\ndescription: How to write.\n---\n${body}\n`;
const files = {
  ".claude/skills/style/SKILL.md": skill("one"),
  ".telemachus/model-profiles.yaml": "profiles:\n  - { name: m, provider: anthropic, model: fast }\n",
};

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
const measure = async ({ engine }: Opened, extra: { commit?: string } = {}) =>
  (await measureOne(engine, { k: 1, concurrency: 1, ...extra })).done;

it("measures a Setup from a commit, whatever the working copy has, without touching it", async () => {
  const seen: string[] = [];
  const opened = await workspace({
    workflows: { writer: STYLED },
    files,
    script: () => [
      (messages: BaseMessage[]) => {
        seen.push(messages.map((m) => String(m.content)).join("\n"));
        return toolCall("write_file", { path: "answer.txt", content: "42" });
      },
      new AIMessage("done"),
    ],
  });
  const { ws } = opened;
  const old = commit(ws, { [FILE]: STYLED.replace("Write the file.", "OLD-INSTRUCTION") });
  commit(ws, {
    [FILE]: STYLED.replace("Write the file.", "NEW-INSTRUCTION"),
    ".claude/skills/style/SKILL.md": skill("two"),
  });
  writeFileSync(join(ws.dir, FILE), STYLED.replace("Write the file.", "DRAFT-INSTRUCTION"));
  const head = git(ws.dir, "rev-parse", "HEAD");
  const status = git(ws.dir, "status", "--porcelain", "--", ".");

  const run = await measure(opened, { commit: old });

  expect(run.trials.map((t) => t.grade)).toEqual([1]);
  expect(seen[0]).toContain("OLD-INSTRUCTION");
  expect(seen[0]).not.toMatch(/NEW-INSTRUCTION|DRAFT-INSTRUCTION/);
  expect(run.measured).toMatchObject({ commit: old, version: old });
  expect(git(ws.dir, "rev-parse", "HEAD")).toBe(head);
  expect(git(ws.dir, "status", "--porcelain", "--", ".")).toBe(status);
  expect(readFileSync(join(ws.dir, FILE), "utf8")).toContain("DRAFT-INSTRUCTION");
  // A commit is stored as its id: no tree of its own, and no copy of its files.
  expect(git(ws.dir, "for-each-ref", "refs/telemachus/setups")).toBe("");
  expect(existsSync(join(ws.dir, ".telemachus/measurements", run.id))).toBe(false);
  const stored = await opened.engine.measurementSetup(run.id);
  expect(stored?.hash).toBe(run.measured!.setup);
  expect(stored?.files.find((f) => f.path === FILE)?.content).toContain("OLD-INSTRUCTION");
}, 60_000);

it("gives a commit and a working copy of identical content the same hash", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files });
  const head = git(opened.ws.dir, "rev-parse", "HEAD");
  const fromCopy = await measure(opened);
  const fromCommit = await measure(opened, { commit: head });
  expect(fromCommit.measured!.setup).toBe(fromCopy.measured!.setup);
}, 60_000);

it("stores a working-copy Setup as a git tree under its hash, once, and opens it from there", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files });
  const { ws } = opened;
  writeFileSync(join(ws.dir, FILE), STYLED.replace("Write the file.", "DRAFT-INSTRUCTION"));
  const first = await measure(opened);
  const second = await measure(opened);
  const hash = first.measured!.setup!;
  const ref = `refs/telemachus/setups/${hash}`;

  expect(first.measured!.commit).toBeUndefined();
  expect(git(ws.dir, "for-each-ref", "--format=%(objecttype)", ref)).toBe("tree");
  expect(git(ws.dir, "for-each-ref", "refs/telemachus/setups").split("\n")).toHaveLength(1);
  expect(git(ws.dir, "ls-tree", "-r", "--name-only", ref).split("\n")).toEqual(
    [FILE, ".claude/skills/style/SKILL.md", ".telemachus/model-profiles.yaml"].sort(),
  );
  for (const run of [first, second]) expect(existsSync(join(ws.dir, ".telemachus/measurements", run.id))).toBe(false);

  // Edited since: what was measured still opens.
  writeFileSync(join(ws.dir, FILE), STYLED);
  const stored = await opened.engine.measurementSetup(first.id);
  expect(stored?.hash).toBe(hash);
  expect(stored?.files.find((f) => f.path === FILE)?.content).toContain("DRAFT-INSTRUCTION");
}, 60_000);

it("refuses a commit that does not exist, or that has no such Workflow", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files });
  await expect(measure(opened, { commit: "deadbeef" })).rejects.toMatchObject({ code: "unknown-commit" });
  git(opened.ws.dir, "rm", "-q", FILE);
  const without = commit(opened.ws, {}, "no writer");
  opened.ws.write({ [FILE]: STYLED });
  await expect(measure(opened, { commit: without })).rejects.toMatchObject({ code: "unknown-workflow" });
}, 60_000);

it("makes a Trial repository of a commit that has no file for it", async () => {
  const ws = createFixtureWorkspace({ ".telemachus/runs/old.json": "{}" });
  try {
    const start = { commit: git(ws.dir, "rev-parse", "HEAD") };
    const made = await createTrialRepository(ws.dir, new WorkspaceGit(ws.dir), { id: "empty", start });
    ws.write({ [`${made.path}/new.txt`]: "new\n" });

    expect(existsSync(join(ws.dir, made.path, ".telemachus"))).toBe(false);
    const diff = await trialDiff(ws.dir, made);
    expect(diff).toContain("+++ b/new.txt");
    expect(diff).not.toContain("old.json");
  } finally {
    ws.cleanup();
  }
});
