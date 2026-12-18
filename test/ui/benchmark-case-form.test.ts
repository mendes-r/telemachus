import { describe, expect, it } from "vitest";
import { caseDoc, caseForm, filesOf, putFile, removeFile, toBase64 } from "../../src/ui/benchmark-case-form.js";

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

  it("gives back an Output Field Grader, by exact value or by pattern", () => {
    for (const match of [{ equals: "approve" }, { pattern: "^ok" }]) {
      const grader = { type: "output-field" as const, field: "verdict", ...match };
      expect(caseDoc([], caseForm({ commit: "abc", grader })).grader).toEqual(grader);
    }
  });

  it("writes the typed Grader of the chosen kind, without the reference an Output Field Grader has no use for", () => {
    const form = caseForm({ commit: "abc", grader: { type: "command", run: "true" }, reference: { commit: "def" } });
    form.kind = "output-field";
    expect(caseDoc([], form)).toEqual({ commit: "abc", inputs: {} });
    form.graders["output-field"] = { field: "ok", match: "equals", value: "yes" };
    expect(caseDoc([], form)).toEqual({
      commit: "abc",
      inputs: {},
      grader: { type: "output-field", field: "ok", equals: "yes" },
    });
  });

  it("gives back a Judge Grader, without the reference it has no use for", () => {
    for (const scale of ["pass-fail", "score"] as const) {
      const grader = { type: "judge" as const, rubric: "Names every change.", scale };
      const form = caseForm({ commit: "abc", grader, reference: { commit: "def" } });
      expect(caseDoc([], form)).toEqual({ commit: "abc", inputs: {}, grader });
    }
  });

  it("starts a new Judge Grader on pass/fail, and leaves it out while nothing is typed", () => {
    const form = caseForm({ commit: "abc" });
    form.kind = "judge";
    expect(form.graders.judge).toEqual({ rubric: "", scale: "pass-fail" });
    expect(caseDoc([], form).grader).toBeUndefined();
  });
});

describe("the hidden files of a Benchmark Case", () => {
  const grader = { type: "command" as const, run: "true" };

  it("writes and removes hidden files as the Case is saved", () => {
    let form = caseForm({ commit: "abc", grader, hidden: ["check/a.sh"] });
    expect(filesOf(form, "hidden")).toEqual([{ path: "check/a.sh" }]);
    form = removeFile(putFile(form, "hidden", "check/b.sh", "Yg=="), "hidden", "check/a.sh");
    expect(caseDoc([], form)).toEqual({
      commit: "abc",
      inputs: {},
      grader,
      hiddenFileChanges: { write: [{ path: "check/b.sh", content: "Yg==" }], remove: ["check/a.sh"] },
    });
  });

  it("encodes a file's bytes for sending, whatever they are and however many", () => {
    expect(toBase64(new TextEncoder().encode("hé\n"))).toBe("aMOpCg==");
    const large = new Uint8Array(200_000).map((_, i) => i % 256);
    expect(toBase64(large)).toBe(Buffer.from(large).toString("base64"));
  });
});
