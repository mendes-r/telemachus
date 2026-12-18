import { describe, expect, it } from "vitest";
import {
  caseDoc,
  caseForm,
  filesOf,
  putFile,
  removeFile,
  toBase64,
  withStart,
} from "../../src/ui/benchmark-case-form.js";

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

describe("the start of a Benchmark Case", () => {
  const grader = { type: "command" as const, run: "true" };

  it("is a commit unless the Case has Starting Files", () => {
    expect(caseForm({ commit: "abc", startingFiles: [] }).start).toBe("commit");
    expect(caseForm({}).start).toBe("commit");
    expect(caseForm({ startingFiles: ["a.txt"] }).start).toBe("files");
    // One that declares both keeps its files: the other choice would delete them.
    expect(caseForm({ commit: "abc", startingFiles: ["a.txt"] }).start).toBe("files");
  });

  it("leaves the commit out of a Case with Starting Files, and writes only what was changed", () => {
    let form = caseForm({ grader, startingFiles: ["a.txt", "b.txt", "c.txt"] });
    expect(caseDoc([], form)).toEqual({ inputs: {}, grader });

    form = putFile(form, "files", "b.txt", "Yg==");
    form = putFile(form, "files", "src/new.js", "bg==");
    form = removeFile(form, "files", "c.txt");
    expect(filesOf(form, "files")).toEqual([
      { path: "a.txt" },
      { path: "b.txt", change: "replaced" },
      { path: "src/new.js", change: "added" },
    ]);
    expect(caseDoc([], form).startingFileChanges).toEqual({
      write: [
        { path: "b.txt", content: "Yg==" },
        { path: "src/new.js", content: "bg==" },
      ],
      remove: ["c.txt"],
    });
  });

  it("forgets an added file that is removed, and takes back a removal that is written over", () => {
    let form = caseForm({ startingFiles: ["a.txt"] });
    form = removeFile(putFile(form, "files", "new.txt", "bg=="), "files", "new.txt");
    form = putFile(removeFile(form, "files", "a.txt"), "files", "a.txt", "YQ==");
    expect(caseDoc([], form).startingFileChanges).toEqual({ write: [{ path: "a.txt", content: "YQ==" }], remove: [] });
  });

  it("removes every Starting File of a Case that is changed to start from a commit", () => {
    let form = putFile(caseForm({ startingFiles: ["a.txt"] }), "files", "new.txt", "bg==");
    form = { ...withStart(form, "commit"), commit: "abc" };
    expect(caseDoc([], form)).toEqual({
      commit: "abc",
      inputs: {},
      startingFileChanges: { write: [], remove: ["a.txt"] },
    });
  });

  it("writes and removes hidden files whatever the Case starts from", () => {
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

  it("takes a patch as the reference of a Case with Starting Files", () => {
    const form = withStart(caseForm({ commit: "abc", grader, reference: { commit: "def" } }), "files");
    expect(form.reference.kind).toBe("patch");
    form.reference.patch = "--- a\n";
    expect(caseDoc([], form)).toEqual({ inputs: {}, grader, reference: { patch: "--- a\n" } });
    // No reference stays none, and a patch stays a patch.
    expect(withStart(caseForm({}), "files").reference.kind).toBe("none");
  });

  it("encodes a file's bytes for sending, whatever they are and however many", () => {
    expect(toBase64(new TextEncoder().encode("hé\n"))).toBe("aMOpCg==");
    const large = new Uint8Array(200_000).map((_, i) => i % 256);
    expect(toBase64(large)).toBe(Buffer.from(large).toString("base64"));
  });
});
