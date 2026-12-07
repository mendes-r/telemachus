import { describe, expect, it } from "vitest";
import { newSkillContent, readSkillForEdit, VALID_SKILL_NAME, writeSkillEdit } from "../../src/engine/skill-editing.js";

const SIMPLE = "---\nname: house-style\ndescription: How we write\nlicense: MIT\n---\nBody text.\n";

describe("readSkillForEdit", () => {
  it("reads the name, description and body of a simple skill", () => {
    expect(readSkillForEdit(SIMPLE)).toEqual({
      name: "house-style",
      description: "How we write",
      body: "Body text.\n",
      editable: true,
    });
  });

  it("is not editable when the name is a multi-line YAML value", () => {
    const content = "---\nname: |\n  multi\n  line\ndescription: ok\n---\nbody\n";
    const state = readSkillForEdit(content);
    expect(state.editable).toBe(false);
    expect(state.reason).toMatch(/name/);
  });

  it("is not editable when the description is a multi-line YAML value", () => {
    const content = "---\nname: ok\ndescription: >\n  multi\n  line\n---\nbody\n";
    const state = readSkillForEdit(content);
    expect(state.editable).toBe(false);
    expect(state.reason).toMatch(/description/);
  });

  it("is not editable when there is no frontmatter", () => {
    expect(readSkillForEdit("just text\n").editable).toBe(false);
  });

  it("treats a missing description as empty, still editable", () => {
    const content = "---\nname: a\n---\nbody\n";
    expect(readSkillForEdit(content)).toMatchObject({ name: "a", description: "", editable: true });
  });
});

describe("writeSkillEdit", () => {
  it("rewrites only the name, description and body, keeping every other frontmatter line byte for byte", () => {
    const next = writeSkillEdit(SIMPLE, { name: "new-name", description: "New description", body: "New body.\n" });
    expect(next).toBe("---\nname: new-name\ndescription: New description\nlicense: MIT\n---\nNew body.\n");
  });

  it("adds a missing description line right after name", () => {
    const content = "---\nname: a\nlicense: MIT\n---\nbody\n";
    const next = writeSkillEdit(content, { name: "a", description: "D", body: "body\n" });
    expect(next).toBe("---\nname: a\ndescription: D\nlicense: MIT\n---\nbody\n");
  });

  it("throws for content with no frontmatter", () => {
    expect(() => writeSkillEdit("no frontmatter", { name: "a", description: "b", body: "c\n" })).toThrow();
  });
});

describe("VALID_SKILL_NAME", () => {
  it.each(["house-style", "a", "a1", "a-b-c", "123"])("accepts %s", (name) => {
    expect(VALID_SKILL_NAME.test(name)).toBe(true);
  });

  it.each(["House-Style", "a_b", "-a", "a-", "a b", ""])("refuses %s", (name) => {
    expect(VALID_SKILL_NAME.test(name)).toBe(false);
  });
});

describe("newSkillContent", () => {
  it("is frontmatter with name and description and an empty body", () => {
    expect(newSkillContent("a", "Does a thing")).toBe("---\nname: a\ndescription: Does a thing\n---\n");
  });
});
