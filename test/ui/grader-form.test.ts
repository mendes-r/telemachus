import { describe, expect, it } from "vitest";
import { graderForm, graderOf } from "../../src/ui/grader-form.js";

describe("the Grader form", () => {
  it("gives back the Grader it was filled from, of each kind", () => {
    for (const grader of [
      { type: "command" as const, setup: "npm ci", run: "npm test", timeoutSeconds: 30 },
      { type: "output-field" as const, field: "verdict", equals: "approve" },
      { type: "output-field" as const, field: "verdict", pattern: "^ok" },
      { type: "judge" as const, rubric: "It is complete.", scale: "score" as const },
    ])
      expect(graderOf(graderForm(grader))).toEqual(grader);
  });

  it("shows the default timeout as empty, and gives it back", () => {
    const form = graderForm({ type: "command", run: "true", timeoutSeconds: 600 });
    expect(form.graders.command.timeoutSeconds).toBe("");
    expect(graderOf(form)).toEqual({ type: "command", run: "true", timeoutSeconds: 600 });
  });

  it("has no Grader while nothing is typed, and keeps what was typed for the kinds not chosen", () => {
    const form = graderForm();
    expect(graderOf(form)).toBeUndefined();
    form.graders.command.run = "true";
    form.kind = "output-field";
    expect(graderOf(form)).toBeUndefined();
    form.graders["output-field"] = { field: "ok", match: "equals", value: "yes" };
    expect(graderOf(form)).toEqual({ type: "output-field", field: "ok", equals: "yes" });
    form.kind = "command";
    expect(graderOf(form)).toMatchObject({ type: "command", run: "true" });
  });
});
