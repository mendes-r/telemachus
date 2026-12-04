import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const open = () => openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });

const skillMd = (name: string, description: string, body = "Do the thing.\n") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

describe("Inventory: skills", () => {
  it("finds skills in every known location with where, name, description and contents", async () => {
    ws = createFixtureWorkspace({
      ".claude/skills/tdd/SKILL.md": skillMd("tdd", "Test first"),
      ".github/skills/review/SKILL.md": skillMd("review", "Review code", "Look hard.\n"),
      ".agents/skills/plan/SKILL.md": skillMd("plan", "Make a plan"),
    });
    const { skills, conflicts, problems } = await (await open()).inventory();
    expect(skills).toEqual([
      {
        kind: "skill",
        name: "plan",
        description: "Make a plan",
        location: ".agents/skills",
        path: ".agents/skills/plan/SKILL.md",
        content: skillMd("plan", "Make a plan"),
        scripts: [],
      },
      {
        kind: "skill",
        name: "review",
        description: "Review code",
        location: ".github/skills",
        path: ".github/skills/review/SKILL.md",
        content: skillMd("review", "Review code", "Look hard.\n"),
        scripts: [],
      },
      {
        kind: "skill",
        name: "tdd",
        description: "Test first",
        location: ".claude/skills",
        path: ".claude/skills/tdd/SKILL.md",
        content: skillMd("tdd", "Test first"),
        scripts: [],
      },
    ]);
    expect(conflicts).toEqual([]);
    expect(problems).toEqual([]);
  });

  it("does not flag identical skills in two locations, but flags differing definitions", async () => {
    ws = createFixtureWorkspace({
      ".claude/skills/same/SKILL.md": skillMd("same", "Same"),
      ".agents/skills/same/SKILL.md": skillMd("same", "Same"),
      ".claude/skills/diff/SKILL.md": skillMd("diff", "One"),
      ".agents/skills/diff/SKILL.md": skillMd("diff", "Two"),
    });
    const { skills, conflicts } = await (await open()).inventory();
    expect(skills).toHaveLength(4);
    expect(conflicts).toEqual([
      { kind: "skill", name: "diff", paths: [".agents/skills/diff/SKILL.md", ".claude/skills/diff/SKILL.md"] },
    ]);
  });

  it("reports malformed skill files as problems without failing the scan", async () => {
    ws = createFixtureWorkspace({
      ".claude/skills/good/SKILL.md": skillMd("good", "Fine"),
      ".claude/skills/nofront/SKILL.md": "just text\n",
      ".claude/skills/noname/SKILL.md": "---\ndescription: x\n---\nbody\n",
      ".claude/skills/unclosed/SKILL.md": "---\nname: unclosed\n",
    });
    const { skills, problems } = await (await open()).inventory();
    expect(skills.map((s) => s.name)).toEqual(["good"]);
    expect(problems.map((p) => p.path)).toEqual([
      ".claude/skills/nofront/SKILL.md",
      ".claude/skills/noname/SKILL.md",
      ".claude/skills/unclosed/SKILL.md",
    ]);
    expect(problems.every((p) => p.message.length > 0)).toBe(true);
  });

  it("leaves the Workspace untouched", async () => {
    ws = createFixtureWorkspace({ ".claude/skills/a/SKILL.md": skillMd("a", "A") });
    await (await open()).inventory();
    expect(execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: ws.dir }).toString()).toBe("");
  });
});
