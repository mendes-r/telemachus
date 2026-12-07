import { describe, expect, it } from "vitest";
import type { SkillResource } from "../../src/engine/index.js";
import {
  closedSkillDocument,
  reduceSkillDocument,
  skillDocumentStatus,
  type SkillDocEvent,
  type SkillDocState,
} from "../../src/ui/editor/skill-document.js";

const skill = (overrides: Partial<SkillResource> = {}): SkillResource => ({
  kind: "skill",
  name: "a",
  description: "A",
  location: ".claude/skills",
  path: ".claude/skills/a/SKILL.md",
  content: "---\nname: a\ndescription: A\n---\nBody.\n",
  ...overrides,
});

const run = (events: SkillDocEvent[], from: SkillDocState = closedSkillDocument) =>
  events.reduce(reduceSkillDocument, from);

describe("opening a skill", () => {
  it("loads a clean draft from the file's frontmatter and body", () => {
    const s = skill();
    const state = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    expect(state).toMatchObject({
      path: s.path,
      draft: { name: "a", description: "A", body: "Body.\n" },
      dirty: false,
      fileChanged: false,
      editable: true,
    });
  });

  it("is read-only with a reason for a multi-line name or description", () => {
    const s = skill({ content: "---\nname: |\n  x\n  y\ndescription: A\n---\nBody.\n" });
    const state = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    expect(state.editable).toBe(false);
    expect(state.reason).toBeDefined();
  });

  it("keeps every path the skill is defined at, and the other files in its folder", () => {
    const s = skill();
    const state = run([
      {
        type: "opened",
        skill: s,
        otherPaths: [s.path, ".agents/skills/a/SKILL.md"],
        otherFiles: [".claude/skills/a/reference.md"],
      },
    ]);
    expect(state.otherPaths).toEqual([s.path, ".agents/skills/a/SKILL.md"]);
    expect(state.otherFiles).toEqual([".claude/skills/a/reference.md"]);
  });
});

describe("editing and saving", () => {
  it("is dirty after an edit and clean again after a save", () => {
    const s = skill();
    const opened = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    const edited = { name: "a", description: "A", body: "New body.\n" };
    const dirty = reduceSkillDocument(opened, { type: "edited", draft: edited });
    expect(dirty).toMatchObject({ draft: edited, dirty: true });
    expect(skillDocumentStatus(dirty)).toBe("Unsaved changes");

    const savedSkill = skill({ content: "---\nname: a\ndescription: A\n---\nNew body.\n" });
    const saved = reduceSkillDocument(dirty, { type: "saved", skill: savedSkill, draft: edited });
    expect(saved).toMatchObject({ dirty: false, fileChanged: false });
    expect(skillDocumentStatus(saved)).toBe("Saved.");
  });

  it("stays dirty when edited again while the save was in flight", () => {
    const s = skill();
    const opened = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    const sent = { name: "a", description: "A", body: "One.\n" };
    const later = { name: "a", description: "A", body: "Two.\n" };
    const state = run(
      [
        { type: "edited", draft: sent },
        { type: "edited", draft: later },
        { type: "saved", skill: skill({ content: "---\nname: a\ndescription: A\n---\nOne.\n" }), draft: sent },
      ],
      opened,
    );
    expect(state).toMatchObject({ draft: later, dirty: true });
  });

  it("shows a refusal", () => {
    const s = skill();
    const opened = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    const refused = reduceSkillDocument(opened, { type: "refused", message: "Can't save that" });
    expect(skillDocumentStatus(refused)).toBe("Can't save that");
  });

  it("ignores edits when nothing is open", () => {
    const state = reduceSkillDocument(closedSkillDocument, {
      type: "edited",
      draft: { name: "a", description: "b", body: "c" },
    });
    expect(state).toBe(closedSkillDocument);
  });
});

describe("the file changing on disk", () => {
  it("reloads a clean draft when the file is hand edited", () => {
    const s = skill();
    const opened = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    const handEdited = skill({ content: "---\nname: a\ndescription: Changed\n---\nBody.\n" });
    const state = reduceSkillDocument(opened, { type: "listed", skills: [handEdited] });
    expect(state).toMatchObject({ draft: { name: "a", description: "Changed", body: "Body.\n" }, dirty: false });
    expect(state.loads).toBe(opened.loads + 1);
  });

  it("keeps unsaved edits and flags the change when the file is hand edited under them", () => {
    const s = skill();
    const state = run([
      { type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] },
      { type: "edited", draft: { name: "a", description: "A", body: "Mine.\n" } },
      { type: "listed", skills: [skill({ content: "---\nname: a\ndescription: Changed\n---\nBody.\n" })] },
    ]);
    expect(state).toMatchObject({
      draft: { name: "a", description: "A", body: "Mine.\n" },
      dirty: true,
      fileChanged: true,
    });
  });

  it("ignores a listing where the content hasn't changed", () => {
    const s = skill();
    const opened = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    expect(reduceSkillDocument(opened, { type: "listed", skills: [s] })).toBe(opened);
  });

  it("does nothing while no skill is open", () => {
    expect(reduceSkillDocument(closedSkillDocument, { type: "listed", skills: [skill()] })).toBe(closedSkillDocument);
  });
});

describe("closing", () => {
  it("returns to the closed state, counting as a load", () => {
    const s = skill();
    const opened = run([{ type: "opened", skill: s, otherPaths: [s.path], otherFiles: [] }]);
    const closed = reduceSkillDocument(opened, { type: "closed" });
    expect(closed).toMatchObject({ path: null, draft: null });
    expect(closed.loads).toBe(opened.loads + 1);
  });
});
