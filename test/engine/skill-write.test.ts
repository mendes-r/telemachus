import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EngineError, openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const open = () => openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });

const skillMd = (name: string, description: string, body = "Do the thing.\n") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

describe("saveSkill", () => {
  it("rewrites the skill's name, description and body in place, keeping other frontmatter lines", async () => {
    ws = createFixtureWorkspace({
      ".claude/skills/a/SKILL.md": "---\nname: a\ndescription: A\nlicense: MIT\n---\nOld body.\n",
    });
    const engine = await open();
    const saved = await engine.saveSkill(".claude/skills/a/SKILL.md", {
      name: "a",
      description: "New description",
      body: "New body.\n",
    });
    expect(saved.description).toBe("New description");
    expect(readFileSync(join(ws.dir, ".claude/skills/a/SKILL.md"), "utf8")).toBe(
      "---\nname: a\ndescription: New description\nlicense: MIT\n---\nNew body.\n",
    );
  });

  it("does not rename the skill's folder when the name changes", async () => {
    ws = createFixtureWorkspace({ ".claude/skills/a/SKILL.md": skillMd("a", "A") });
    const engine = await open();
    await engine.saveSkill(".claude/skills/a/SKILL.md", { name: "renamed", description: "A", body: "Body.\n" });
    const inv = await engine.inventory();
    expect(inv.skills).toEqual([
      expect.objectContaining({ name: "renamed", path: ".claude/skills/a/SKILL.md", location: ".claude/skills" }),
    ]);
  });

  it("refuses to rewrite a skill with a multi-line name or description", async () => {
    ws = createFixtureWorkspace({
      ".claude/skills/a/SKILL.md": "---\nname: |\n  multi\n  line\ndescription: ok\n---\nbody\n",
    });
    const engine = await open();
    await expect(
      engine.saveSkill(".claude/skills/a/SKILL.md", { name: "a", description: "x", body: "y\n" }),
    ).rejects.toThrow(EngineError);
  });

  it("nothing is committed", async () => {
    ws = createFixtureWorkspace({ ".claude/skills/a/SKILL.md": skillMd("a", "A") });
    const engine = await open();
    await engine.saveSkill(".claude/skills/a/SKILL.md", { name: "a", description: "Edited", body: "Body.\n" });
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: ws.dir }).toString();
    expect(status).toContain("SKILL.md");
  });
});

describe("skillFiles", () => {
  it("lists other files in the skill's folder, never SKILL.md itself", async () => {
    ws = createFixtureWorkspace({
      ".claude/skills/a/SKILL.md": skillMd("a", "A"),
      ".claude/skills/a/reference.md": "notes",
    });
    const engine = await open();
    expect(await engine.skillFiles(".claude/skills/a/SKILL.md")).toEqual([".claude/skills/a/reference.md"]);
  });
});

describe("createSkill", () => {
  it("creates <location>/<name>/SKILL.md with empty body and shows it in the Inventory", async () => {
    ws = createFixtureWorkspace({});
    const engine = await open();
    const created = await engine.createSkill({
      name: "new-skill",
      description: "Does a thing",
      location: ".claude/skills",
    });
    expect(created).toMatchObject({
      name: "new-skill",
      description: "Does a thing",
      path: ".claude/skills/new-skill/SKILL.md",
    });
    expect(readFileSync(join(ws.dir, created.path), "utf8")).toBe(
      "---\nname: new-skill\ndescription: Does a thing\n---\n",
    );
    const inv = await engine.inventory();
    expect(inv.skills.map((s) => s.name)).toContain("new-skill");
  });

  it("defaults to the first known location the Workspace already has a skill in", async () => {
    ws = createFixtureWorkspace({ ".agents/skills/existing/SKILL.md": skillMd("existing", "E") });
    const engine = await open();
    const created = await engine.createSkill({ name: "new-skill", description: "D" });
    expect(created.location).toBe(".agents/skills");
  });

  it("defaults to .agents/skills when the Workspace has no skill yet", async () => {
    ws = createFixtureWorkspace({});
    const engine = await open();
    const created = await engine.createSkill({ name: "new-skill", description: "D" });
    expect(created.location).toBe(".agents/skills");
  });

  it("refuses an invalid name", async () => {
    ws = createFixtureWorkspace({});
    const engine = await open();
    await expect(engine.createSkill({ name: "Not Valid", description: "D" })).rejects.toThrow(EngineError);
  });

  it("refuses a name whose folder already exists in the chosen location", async () => {
    ws = createFixtureWorkspace({ ".claude/skills/dup/SKILL.md": skillMd("dup", "D") });
    const engine = await open();
    await expect(engine.createSkill({ name: "dup", description: "D", location: ".claude/skills" })).rejects.toThrow(
      EngineError,
    );
  });

  it("refuses a name already used in a different known location", async () => {
    ws = createFixtureWorkspace({ ".claude/skills/dup/SKILL.md": skillMd("dup", "D") });
    const engine = await open();
    await expect(engine.createSkill({ name: "dup", description: "D", location: ".agents/skills" })).rejects.toThrow(
      EngineError,
    );
  });

  it("nothing is committed", async () => {
    ws = createFixtureWorkspace({});
    const engine = await open();
    await engine.createSkill({ name: "new-skill", description: "D", location: ".claude/skills" });
    const status = execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: ws.dir }).toString();
    expect(status).toContain("new-skill");
  });
});
