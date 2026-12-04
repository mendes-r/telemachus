import { describe, expect, it } from "vitest";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import { autoLayout, skillChips, toolChips, transitionLabel } from "../../src/ui/editor/step-box.js";

const step = (extra: object) =>
  WorkflowSchema.parse({ name: "W", steps: [{ id: "a", instruction: "A", model: { name: "m" }, ...extra }] }).steps[0]!;

describe("transitionLabel", () => {
  it("shortens a Guard to one word and keeps the full wording", () => {
    expect(transitionLabel({ type: "operator-approval" })).toEqual({
      short: "approval",
      full: "Guard: Operator approval",
    });
    expect(transitionLabel({ type: "output-schema" })).toEqual({
      short: "schema",
      full: "Guard: Output matches its schema",
    });
    expect(transitionLabel(undefined)).toBeUndefined();
  });
});

describe("Step box", () => {
  it("shows each skill once, by name, marking those with Skill Scripts", () => {
    const skills = { required: ["release"], available: ["lint", "release"] };
    expect(skillChips(step({ skills }), new Set(["release"]))).toEqual([
      { label: "lint", title: "lint (On demand)", scripts: false },
      { label: "release", title: "release (Always loaded)", scripts: true },
    ]);
  });

  it("shows MCP tools with their server, then file access, then Shell", () => {
    const tools = { mcpTools: [{ server: "demo", tool: "echo" }], shell: true };
    expect(toolChips(step({ ...tools, files: { write: false } })).map((c) => c.label)).toEqual([
      "demo / echo",
      "Read files",
      "Shell",
    ]);
    expect(toolChips(step({ files: { write: true } })).map((c) => c.label)).toEqual(["Read and write"]);
    expect(toolChips(step({}))).toEqual([]);
  });

  it("leaves room between Steps in a column for tall boxes", () => {
    const many = ["a", "b", "c", "d"];
    const wf = WorkflowSchema.parse({
      name: "W",
      steps: ["start", "tall", "next"].map((id) => ({
        id,
        instruction: "x",
        model: { name: "m" },
        ...(id === "tall" && {
          skills: { required: many, available: [] },
          mcpTools: many.map((tool) => ({ server: "s", tool })),
        }),
      })),
      transitions: [
        { from: "start", to: "tall" },
        { from: "start", to: "next" },
      ],
    });
    const at = autoLayout(wf);
    expect(at.tall).toEqual({ x: 340, y: 0 });
    // Name and model, a status, and two rows of three chips and "+1", each on its own line, are about 270px tall.
    expect(at.next!.y).toBeGreaterThanOrEqual(290);
  });
});
