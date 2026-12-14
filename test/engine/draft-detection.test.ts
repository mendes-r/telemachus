import { describe, expect, it } from "vitest";
import { versionOf, type DraftEvidence } from "../../src/engine/draft-detection.js";
import type { WorkspaceProfiles } from "../../src/engine/model-profiles-file.js";
import type { SkillResource } from "../../src/engine/resources.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";

const FILE = ".telemachus/workflows/flow.yaml";
const SKILL = ".claude/skills/review/SKILL.md";
const PROFILES = ".telemachus/model-profiles.yaml";

const step = (model: string, skills: string[] = []) =>
  ({ id: "a", model, skills: { required: skills, available: [] } }) as unknown as Workflow["steps"][number];
const workflow = (...steps: Workflow["steps"]) => ({ name: "Flow", steps }) as unknown as Workflow;

/** Files git has committed, by path; the rest are uncommitted or untracked. `committedProfiles` is the file at HEAD. */
function evidence(committed: string[], committedProfiles?: string, skills: string[] = []): DraftEvidence {
  return {
    git: {
      fileVersion: async (file) => (committed.includes(file) ? { draft: false, version: "abc123" } : { draft: true }),
      fileAt: async (_commit, file) => (file === PROFILES ? committedProfiles : undefined),
      // One commit, which wrote the Workflow.
      commitsTouching: async () => [{ commit: "abc123", parents: [], date: "2026-01-01T00:00:00Z", message: "add" }],
      filesAt: async () => [{ mode: "100644", id: "blob", path: FILE }],
      blob: async () => yaml("fast"),
    },
    skillResources: async () => skills.map((name) => ({ name, path: SKILL }) as SkillResource),
  };
}

const yaml = (model: string) => `name: Flow\nsteps:\n  - id: a\n    instruction: A.\n    model: ${model}\n`;
function profiles(model: string, current: { name: string; model: string }): WorkspaceProfiles {
  return {
    profiles: [{ name: current.name, provider: "openai", model: current.model, saved: true }],
    workflows: [{ id: "flow", file: FILE, source: yaml(model) }],
  };
}
const COMMITTED = "profiles:\n  - { name: fast, provider: openai, model: small }\n";

describe("a Run's Workflow Version or Draft Run", () => {
  it("is a Draft Run when the Workflow was never saved, or has uncommitted changes", async () => {
    const wf = workflow(step("fast"));
    const p = profiles("fast", { name: "fast", model: "small" });
    expect(await versionOf(evidence([FILE]), { file: undefined, workflow: wf, profiles: p })).toMatchObject({
      draft: true,
      draftReason: "workflow",
    });
    expect(await versionOf(evidence([]), { file: FILE, workflow: wf, profiles: p })).toMatchObject({
      draft: true,
      draftReason: "workflow",
    });
  });

  it("is a Workflow Version when the file, its declared skills and its Model Profiles are committed", async () => {
    const wf = workflow(step("fast", ["review"]));
    const p = profiles("fast", { name: "fast", model: "small" });
    expect(
      await versionOf(evidence([FILE, SKILL], COMMITTED, ["review"]), { file: FILE, workflow: wf, profiles: p }),
    ).toEqual({
      draft: false,
      workflowVersion: "abc123",
    });
  });

  it("is a Draft Run, naming the skill, when a declared skill is uncommitted", async () => {
    const wf = workflow(step("fast", ["review"]));
    const p = profiles("fast", { name: "fast", model: "small" });
    expect(
      await versionOf(evidence([FILE], COMMITTED, ["review"]), { file: FILE, workflow: wf, profiles: p }),
    ).toMatchObject({
      draft: true,
      draftReason: "skill",
      draftSkill: "review",
    });
  });

  it("ignores a declared skill that is not in the Inventory", async () => {
    const wf = workflow(step("fast", ["missing"]));
    const p = profiles("fast", { name: "fast", model: "small" });
    expect(await versionOf(evidence([FILE], COMMITTED), { file: FILE, workflow: wf, profiles: p })).toMatchObject({
      draft: false,
    });
  });

  it("is a Draft Run, naming the Model Profile, when its model differs from the committed one", async () => {
    const wf = workflow(step("fast"));
    const p = profiles("fast", { name: "fast", model: "newer" });
    expect(await versionOf(evidence([FILE], COMMITTED), { file: FILE, workflow: wf, profiles: p })).toMatchObject({
      draft: true,
      draftReason: "model-profile",
      draftModelProfile: "fast",
    });
  });
});
