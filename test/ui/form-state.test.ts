import { describe, expect, it } from "vitest";
import { WorkflowSchema, type Workflow } from "../../src/engine/workflow-schema.js";
import {
  addEval,
  addInput,
  addResource,
  addStep,
  evalIdProblem,
  parseJsonSchemaText,
  parsePaths,
  patchEval,
  patchInput,
  patchStep,
  removeEval,
  removeInput,
  removeShell,
  removeSkill,
  renameStep,
  setFiles,
  setGuard,
  setQuestions,
  setUnlimitedTurns,
  stepIdProblem,
  toggleMcpTool,
  toggleRead,
  toggleSkill,
} from "../../src/ui/editor/form-state.js";

const wf = (): Workflow =>
  WorkflowSchema.parse({
    name: "W",
    steps: [
      { id: "a", instruction: "A", model: { name: "m" } },
      { id: "b", instruction: "B", model: { name: "m" }, reads: ["a"] },
    ],
    transitions: [{ from: "a", to: "b" }],
    layout: { a: { x: 1, y: 2 } },
  });
const stepA = (w: Workflow) => w.steps[0]!;

describe("Step panel state", () => {
  it("toggles required and available skills independently", () => {
    let w = toggleSkill(wf(), "a", "required", "lint", true);
    w = toggleSkill(w, "a", "available", "deploy", true);
    expect(stepA(w).skills).toEqual({ required: ["lint"], available: ["deploy"] });
    w = toggleSkill(w, "a", "required", "lint", false);
    expect(stepA(w).skills.required).toEqual([]);
  });

  it("adds and removes MCP tools without duplicates", () => {
    let w = toggleMcpTool(wf(), "a", { server: "git", tool: "log" }, true);
    w = toggleMcpTool(w, "a", { server: "git", tool: "log" }, true);
    expect(stepA(w).mcpTools).toEqual([{ server: "git", tool: "log" }]);
    w = toggleMcpTool(w, "a", { server: "git", tool: "log" }, false);
    expect(stepA(w).mcpTools).toEqual([]);
  });

  it("grants file tools with path patterns, or removes the grant", () => {
    expect(parsePaths("src/**\n docs/*.md \n\n")).toEqual(["src/**", "docs/*.md"]);
    let w = setFiles(wf(), "a", { write: true, paths: parsePaths("src/**") });
    expect(stepA(w).files).toEqual({ write: true, paths: ["src/**"] });
    w = setFiles(w, "a", { write: false, paths: [] });
    expect(stepA(w).files).toEqual({ write: false, paths: ["**"] });
    w = setFiles(w, "a", undefined);
    expect(stepA(w).files).toBeUndefined();
  });

  it("toggles a Step's Turn limit to unlimited and back to the default", () => {
    let w = setUnlimitedTurns(wf(), "a", true);
    expect(stepA(w).maxTurns).toBe("unlimited");
    w = setUnlimitedTurns(w, "a", false);
    expect(stepA(w).maxTurns).toBe(25);
  });

  it("turns Operator Questions on and off for a Step, leaving the rest of it unchanged", () => {
    const before = stepA(wf());
    let w = setQuestions(wf(), "a", true);
    expect(stepA(w)).toEqual({ ...before, questions: true });
    expect(w.steps[1]).toEqual(wf().steps[1]);
    w = setQuestions(w, "a", false);
    expect(stepA(w)).toEqual(before);
    expect("questions" in stepA(w)).toBe(false);
  });

  it("parses a JSON schema text, reporting invalid JSON", () => {
    expect(parseJsonSchemaText('{"type":"object"}')).toEqual({ ok: true, schema: { type: "object" } });
    expect(parseJsonSchemaText("{nope")).toMatchObject({ ok: false });
    expect(parseJsonSchemaText("[1]")).toMatchObject({ ok: false });
  });

  it("toggles reads by Step id and patches scalar fields", () => {
    let w = toggleRead(wf(), "b", "a", false);
    expect(w.steps[1]!.reads).toEqual([]);
    w = toggleRead(w, "b", "a", true);
    expect(w.steps[1]!.reads).toEqual(["a"]);
    w = patchStep(w, "a", { maxAttempts: 5, onExhausted: "pause", shell: true });
    expect(stepA(w)).toMatchObject({ maxAttempts: 5, onExhausted: "pause", shell: true });
  });

  it("renaming a Step follows through reads, transitions and layout", () => {
    const w = renameStep(wf(), "a", "first");
    expect(w.steps[0]!.id).toBe("first");
    expect(w.steps[1]!.reads).toEqual(["first"]);
    expect(w.transitions).toEqual([{ from: "first", to: "b" }]);
    expect(w.layout).toEqual({ first: { x: 1, y: 2 } });
  });

  it("adds, edits and removes Evals with unique ids", () => {
    let w = addEval(wf(), "a");
    w = addEval(w, "a");
    const ids = stepA(w).evals.map((e) => e.id);
    expect(new Set(ids).size).toBe(2);
    w = patchEval(w, "a", ids[0]!, { rubric: "Is it kind?" });
    expect(stepA(w).evals[0]).toMatchObject({ type: "judge", rubric: "Is it kind?" });
    w = removeEval(w, "a", ids[0]!);
    expect(stepA(w).evals.map((e) => e.id)).toEqual([ids[1]]);
  });

  it("says why an Eval id can't be applied", () => {
    const w = addEval(addEval(wf(), "a"), "a");
    const [a, b] = stepA(w).evals.map((e) => e.id);
    expect(evalIdProblem(w, "a", a!, "")).toBe("An Eval id can't be empty.");
    expect(evalIdProblem(w, "a", a!, b!)).toBe(`Another Eval on this Step is already called "${b}".`);
    expect(evalIdProblem(w, "a", a!, a!)).toBeNull();
    expect(evalIdProblem(w, "a", a!, "renamed")).toBeNull();
  });
});

describe("Transition and Workflow panel state", () => {
  it("adds and removes a Guard on a Transition", () => {
    let w = setGuard(wf(), "a", "b", { type: "operator-approval" });
    expect(w.transitions[0]).toEqual({ from: "a", to: "b", guard: { type: "operator-approval" } });
    w = setGuard(w, "a", "b", undefined);
    expect(w.transitions[0]).toEqual({ from: "a", to: "b" });
  });

  it("declares, edits and removes Run Inputs", () => {
    let w = addInput(wf());
    w = patchInput(w, 0, { name: "topic", type: "number", description: "What", required: false });
    expect(w.inputs).toEqual([{ name: "topic", type: "number", description: "What", required: false }]);
    w = removeInput(w, 0);
    expect(w.inputs).toEqual([]);
  });
});

describe("addStep", () => {
  it("appends a Step that passes the schema, with the previous Step's model", () => {
    const next = addStep(wf());
    expect(next.steps.map((s) => s.id)).toEqual(["a", "b", "step-3"]);
    expect(next.steps[2]).toMatchObject({ model: { name: "m" }, output: { type: "text" }, maxAttempts: 3 });
    expect(WorkflowSchema.safeParse(next).success).toBe(true);
  });

  it("skips ids that are already taken", () => {
    const withStep3 = renameStep(wf(), "a", "step-3");
    expect(addStep(withStep3).steps.map((s) => s.id)).toEqual(["step-3", "b", "step-4"]);
  });

  it("gives the first Step of an empty Workflow the default model", () => {
    const empty = { ...wf(), steps: [], transitions: [] };
    expect(addStep(empty).steps[0]).toMatchObject({ id: "step-1", model: { provider: "anthropic" } });
  });

  it("leaves the original Workflow alone", () => {
    const original = wf();
    addStep(original);
    expect(original.steps).toHaveLength(2);
  });
});

describe("stepIdProblem", () => {
  it("accepts an unused id, and the Step's own id", () => {
    expect(stepIdProblem(wf(), "a", "fresh")).toBeNull();
    expect(stepIdProblem(wf(), "a", "a")).toBeNull();
  });

  it("refuses an empty id", () => {
    expect(stepIdProblem(wf(), "a", "")).toMatch(/empty/);
  });

  it("refuses an id that another Step has, and says which", () => {
    expect(stepIdProblem(wf(), "a", "b")).toBe('Another Step is already called "b".');
  });
});

describe("addResource", () => {
  const wf = addStep({ name: "W", inputs: [], steps: [], transitions: [] });

  it("grants a dropped skill as Required, once", () => {
    const next = addResource(wf, "step-1", { kind: "skill", name: "s" });
    expect(next.steps[0]!.skills.required).toEqual(["s"]);
    expect(addResource(next, "step-1", { kind: "skill", name: "s" })).toBe(next);
  });

  it("grants a dropped tool", () => {
    const next = addResource(wf, "step-1", { kind: "tool", server: "a", tool: "b" });
    expect(next.steps[0]!.mcpTools).toEqual([{ server: "a", tool: "b" }]);
  });

  it("declares a dropped skill as Available when dropped there, moving it if it was Required", () => {
    const required = addResource(wf, "step-1", { kind: "skill", name: "s" });
    const moved = addResource(required, "step-1", { kind: "skill", name: "s" }, "available");
    expect(moved.steps[0]!.skills).toEqual({ required: [], available: ["s"] });
    expect(removeSkill(moved, "step-1", "s").steps[0]!.skills).toEqual({ required: [], available: [] });
  });

  it("grants dropped file tools with their access, keeping the path patterns", () => {
    const read = addResource(wf, "step-1", { kind: "files", write: false });
    expect(read.steps[0]!.files).toEqual({ write: false, paths: ["**"] });
    const narrowed = setFiles(read, "step-1", { write: false, paths: ["docs/**"] });
    const write = addResource(narrowed, "step-1", { kind: "files", write: true });
    expect(write.steps[0]!.files).toEqual({ write: true, paths: ["docs/**"] });
  });

  it("grants and removes the Shell tool", () => {
    const shell = addResource(wf, "step-1", { kind: "shell" });
    expect(shell.steps[0]!.shell).toBe(true);
    expect("shell" in removeShell(shell, "step-1").steps[0]!).toBe(false);
  });
});
