import { describe, expect, it } from "vitest";
import { caseDoc, caseForm } from "../../src/ui/benchmark-case-form.js";

const inputs = [
  { name: "issue", type: "string" as const, required: true },
  { name: "size", type: "number" as const, required: false },
  { name: "strict", type: "boolean" as const, required: false },
];

describe("the Benchmark Case form", () => {
  it("gives back the Case it was filled from", () => {
    const stored = {
      commit: "a".repeat(40),
      inputs: { issue: "Commas.", size: 3, strict: true },
      grader: { type: "command" as const, setup: "npm ci", run: "npm test", timeoutSeconds: 30 },
      reference: { patch: "--- a\n" },
    };
    expect(caseDoc(inputs, caseForm(stored))).toEqual(stored);
  });

  it("leaves out what is left empty: the Grader, the reference and optional Run Inputs", () => {
    const form = caseForm({ commit: "abc", inputs: { issue: "Commas." } });
    expect(caseDoc(inputs, form)).toEqual({ commit: "abc", inputs: { issue: "Commas.", strict: false } });
  });

  it("leaves the default timeout out, and shows it as empty", () => {
    const form = caseForm({ commit: "abc", grader: { type: "command", run: "true", timeoutSeconds: 600 } });
    expect(form.graders.command.timeoutSeconds).toBe("");
    expect(caseDoc([], form).grader).toEqual({ type: "command", run: "true" });
  });
});
