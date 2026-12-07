import { describe, expect, it } from "vitest";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import { openWorkflow } from "../../src/ui/guide/open-workflow.js";

const draft = { name: "Notes", inputs: [], steps: [], transitions: [] } as unknown as Workflow;
const closed = { id: null, draft: null, dirty: false, check: "done" as const, problems: [], entry: undefined };

describe("what the browser tells the Guide is open", () => {
  it("is nothing when no Workflow is open", () => {
    expect(openWorkflow(closed)).toEqual({ state: "none" });
  });

  it("is the draft, whether it is saved, and the problems the editor lists", () => {
    const problem = { rule: "missing-instruction" as const, step: "a", message: "Step a has no instruction" };
    expect(openWorkflow({ ...closed, id: "notes", draft, dirty: true, problems: [problem] })).toEqual({
      state: "open",
      id: "notes",
      draft,
      unsaved: true,
      check: "done",
      problems: [problem],
    });
  });

  it("is also whether those problems are known yet", () => {
    const open = openWorkflow({ ...closed, id: "notes", draft, check: "failed" });
    expect(open).toMatchObject({ check: "failed" });
  });

  it("is that the file is not a valid Workflow, with the problems the editor lists for it", () => {
    const entry = { id: "broken", valid: false, problems: ["Not valid YAML: bad indent"] };
    expect(openWorkflow({ ...closed, id: "broken", entry })).toEqual({
      state: "invalid-file",
      id: "broken",
      problems: ["Not valid YAML: bad indent"],
    });
  });
});
