import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

const skillMd = (name: string, description = "A skill", body = "Do the thing.\n") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

const WORKFLOW_WITH_SKILL = `
name: Work
steps:
  - id: work
    instruction: Do the work.
    model: { name: m }
    skills: { required: [house] }
`;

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

describe("a Run is a Draft when a skill its Steps declare is uncommitted", () => {
  it("is not a Draft when the declared skill is committed", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW_WITH_SKILL,
      ".claude/skills/house/SKILL.md": skillMd("house"),
    });
    const record = await (await (await engineFor()).startRun("work", {})).done;
    expect(record.draft).toBe(false);
    expect(record.workflowVersion).toBeDefined();
  });

  it("is a Draft when the declared skill has uncommitted changes", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW_WITH_SKILL,
      ".claude/skills/house/SKILL.md": skillMd("house"),
    });
    writeFileSync(join(ws.dir, ".claude/skills/house/SKILL.md"), skillMd("house", "A skill", "Edited.\n"));
    const record = await (await (await engineFor()).startRun("work", {})).done;
    expect(record.draft).toBe(true);
    expect(record.draftReason).toBe("skill");
    expect(record.draftSkill).toBe("house");
    expect(record.workflowVersion).toBeUndefined();
  });

  it("is a Draft when the declared skill is new and untracked", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW_WITH_SKILL });
    mkdirSync(join(ws.dir, ".claude/skills/house"), { recursive: true });
    writeFileSync(join(ws.dir, ".claude/skills/house/SKILL.md"), skillMd("house"));
    const record = await (await (await engineFor()).startRun("work", {})).done;
    expect(record.draft).toBe(true);
    expect(record.draftReason).toBe("skill");
  });

  it("is not a Draft when an edited skill is not declared by any Step", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW,
      ".claude/skills/other/SKILL.md": skillMd("other"),
    });
    writeFileSync(join(ws.dir, ".claude/skills/other/SKILL.md"), skillMd("other", "A skill", "Edited.\n"));
    const record = await (await (await engineFor()).startRun("work", {})).done;
    expect(record.draft).toBe(false);
  });

  it("is not a Draft when an extra file in a declared skill's folder is edited, only SKILL.md itself", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW_WITH_SKILL,
      ".claude/skills/house/SKILL.md": skillMd("house"),
      ".claude/skills/house/reference.md": "notes",
    });
    writeFileSync(join(ws.dir, ".claude/skills/house/reference.md"), "edited notes");
    const record = await (await (await engineFor()).startRun("work", {})).done;
    expect(record.draft).toBe(false);
  });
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

  it("says the file is unchanged when the Run's Workflow Version is a commit to one of its skills", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW_WITH_SKILL, ".claude/skills/house/SKILL.md": skillMd("house") });
    writeFileSync(join(ws.dir, ".claude/skills/house/SKILL.md"), skillMd("house", "A skill", "Edited.\n"));
    git(ws.dir, "commit", "-am", "sharpen");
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

const SKILL = ".claude/skills/house/SKILL.md";
const PROFILES = ".telemachus/model-profiles.yaml";

/** Writes the files and commits them; returns the commit. */
const commit = (message: string, files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(ws.dir, file)), { recursive: true });
    writeFileSync(join(ws.dir, file), content);
  }
  git(ws.dir, "add", "-A");
  git(ws.dir, "commit", "-m", message);
  return git(ws.dir, "rev-parse", "HEAD");
};
const runVersion = async () => (await (await (await engineFor()).startRun("work", {})).done).workflowVersion;

describe("a Workflow Version covers the skills its Steps declare and the Model Profiles they name", () => {
  it("is the commit that changed a declared skill, when that is newest", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW_WITH_SKILL, [SKILL]: skillMd("house") });
    const changed = commit("sharpen the house skill", { [SKILL]: skillMd("house", "A skill", "Edited.\n") });
    commit("unrelated", { "other.txt": "x" });
    expect(await runVersion()).toBe(changed);
  });

  const WORKFLOW_WITH_PROFILE = `
name: Work
steps:
  - { id: work, instruction: Do the work., model: fast }
`;
  const profiles = (fast: string, spare = "a") =>
    `profiles:\n  - { name: Fast, provider: anthropic, model: ${fast} }\n  - { name: spare, provider: anthropic, model: ${spare} }\n`;

  it("is the commit that changed any other file of a declared skill's folder", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW_WITH_SKILL,
      [SKILL]: skillMd("house"),
      ".claude/skills/house/scripts/check.sh": "exit 0\n",
    });
    const changed = commit("stricter check", { ".claude/skills/house/scripts/check.sh": "exit 1\n" });
    commit("unrelated", { "other.txt": "x" });
    expect(await runVersion()).toBe(changed);
    expect((await (await engineFor()).workflowVersions("work"))[0]!.changed).toEqual(["skills"]);
  });

  it("is the commit that made a file of a declared skill executable", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW_WITH_SKILL,
      [SKILL]: skillMd("house"),
      ".claude/skills/house/check.sh": "exit 0\n",
    });
    git(ws.dir, "update-index", "--chmod=+x", ".claude/skills/house/check.sh");
    git(ws.dir, "commit", "-m", "executable");
    const changed = git(ws.dir, "rev-parse", "HEAD");
    expect((await (await engineFor()).workflowVersions("work"))[0]!.commit).toBe(changed);
  });

  it("is the commit that repointed a named Model Profile, not one that changed another profile", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW_WITH_PROFILE, [PROFILES]: profiles("small") });
    const repointed = commit("fast is bigger now", { [PROFILES]: profiles("bigger") });
    commit("repoint the spare", { [PROFILES]: profiles("bigger", "b") });
    commit("make spare the default", { [PROFILES]: "default: spare\n# a comment\n" + profiles("bigger", "b") });
    expect(await runVersion()).toBe(repointed);
  });

  it("is not moved by a commit that touches nothing the Workflow uses", async () => {
    ws = createFixtureWorkspace({
      [FILE]: WORKFLOW_WITH_SKILL,
      [SKILL]: skillMd("house"),
      ".claude/skills/other/SKILL.md": skillMd("other"),
    });
    const first = git(ws.dir, "rev-parse", "HEAD");
    commit("edit another skill", { ".claude/skills/other/SKILL.md": skillMd("other", "A skill", "Edited.\n") });
    expect(await runVersion()).toBe(first);
  });
});

const skillFile = (body: string) => skillMd("house", "A skill", body);

describe("listing a Workflow's Workflow Versions", () => {
  it("lists them newest first, each saying what its commit changed", async () => {
    ws = createFixtureWorkspace({ "README.md": "x" });
    const written = commit("add the work Workflow", {
      [FILE]: WORKFLOW_WITH_SKILL.replace("{ name: m }", "fast"),
      [SKILL]: skillFile("One.\n"),
      [PROFILES]: "profiles:\n  - { name: fast, provider: anthropic, model: small }\n",
    });
    const skilled = commit("sharpen the house skill", { [SKILL]: skillFile("Two.\n") });
    commit("unrelated", { "other.txt": "x" });
    const repointed = commit("fast is bigger now", {
      [PROFILES]: "profiles:\n  - { name: fast, provider: anthropic, model: bigger }\n",
    });

    const engine = await engineFor();
    const versions = await engine.workflowVersions("work");

    expect(versions.map((v) => [v.commit, v.message, v.changed])).toEqual([
      [repointed, "fast is bigger now", ["model-profiles"]],
      [skilled, "sharpen the house skill", ["skills"]],
      [written, "add the work Workflow", ["workflow", "skills", "model-profiles"]],
    ]);
    expect(versions[0]!.date).toBe(git(ws.dir, "log", "-1", "--format=%cI"));
    expect((await (await engine.startRun("work", {})).done).workflowVersion).toBe(repointed);
  });

  it("names only the Workflow for a first commit with no skills or Model Profiles", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    expect((await (await engineFor()).workflowVersions("work")).map((v) => v.changed)).toEqual([["workflow"]]);
  });

  it("lists nothing for a Workflow that was never committed", async () => {
    ws = createFixtureWorkspace({ "README.md": "x" });
    mkdirSync(join(ws.dir, ".telemachus/workflows"), { recursive: true });
    writeFileSync(join(ws.dir, FILE), WORKFLOW);
    expect(await (await engineFor()).workflowVersions("work")).toEqual([]);
  });

  it("fails for a Workflow that does not exist", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW });
    await expect((await engineFor()).workflowVersions("nope")).rejects.toMatchObject({ code: "unknown-workflow" });
  });

  it("lists one version for branches that changed different things and were merged, and both once they combine", async () => {
    ws = createFixtureWorkspace({ [FILE]: WORKFLOW_WITH_SKILL, [SKILL]: skillFile("One.\n") });
    const first = git(ws.dir, "rev-parse", "HEAD");
    git(ws.dir, "switch", "-q", "-c", "side");
    const reworded = commit("reword", { [FILE]: WORKFLOW_WITH_SKILL.replace("Do the work.", "Work hard.") });
    git(ws.dir, "switch", "-q", "main");
    commit("edit another skill", { ".claude/skills/other/SKILL.md": skillMd("other") });
    git(ws.dir, "merge", "-q", "--no-ff", "-m", "bring in the rewording", "side");
    const engine = await engineFor();
    // The merge only brought the rewording in, so it is not a version of its own.
    expect((await engine.workflowVersions("work")).map((v) => v.commit)).toEqual([reworded, first]);

    git(ws.dir, "switch", "-q", "side");
    commit("reword again", { [FILE]: WORKFLOW_WITH_SKILL.replace("Do the work.", "Work harder.") });
    git(ws.dir, "switch", "-q", "main");
    commit("sharpen", { [SKILL]: skillFile("Two.\n") });
    git(ws.dir, "merge", "-q", "--no-ff", "-m", "combine both", "side");
    const merged = git(ws.dir, "rev-parse", "HEAD");
    expect((await engine.workflowVersions("work"))[0]!.commit).toBe(merged);
    expect(await runVersion()).toBe(merged);
  });

  it("works in a Workspace that is a folder of its repository", async () => {
    ws = createFixtureWorkspace({ [`app/${FILE}`]: WORKFLOW_WITH_SKILL, [`app/${SKILL}`]: skillFile("One.\n") });
    const changed = commit("sharpen", { [`app/${SKILL}`]: skillFile("Two.\n") });
    const engine = await openEngine({
      workspaceDir: join(ws.dir, "app"),
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: () => new ScriptedChatModel([new AIMessage("done")]),
    });
    expect((await engine.workflowVersions("work"))[0]!.commit).toBe(changed);
  });
});
