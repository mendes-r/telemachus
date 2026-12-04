import { describe, expect, it } from "vitest";
import { WorkflowSchema, type Workflow } from "../../src/engine/workflow-schema.js";
import {
  addEval,
  addInput,
  addStep,
  draftProblems,
  runInputsSection,
  sectionsWithProblems,
  evalIdProblem,
  parseJsonSchemaText,
  parsePaths,
  patchEval,
  patchInput,
  patchStep,
  removeEval,
  removeInput,
  renameStep,
  setFiles,
  setGuard,
  stepIdProblem,
  saveBlocker,
  toggleMcpTool,
  toggleRead,
  setSkill,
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
  it("sets how a skill is loaded, keeping each skill once, or removes it", () => {
    let w = setSkill(wf(), "a", "lint", "required");
    w = setSkill(w, "a", "deploy", "available");
    expect(stepA(w).skills).toEqual({ required: ["lint"], available: ["deploy"] });
    w = setSkill(w, "a", "lint", "available");
    expect(stepA(w).skills).toEqual({ required: [], available: ["deploy", "lint"] });
    w = setSkill(w, "a", "lint", undefined);
    expect(stepA(w).skills).toEqual({ required: [], available: ["deploy"] });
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
  it("appends a Step with the previous Step's model and an empty instruction", () => {
    const next = addStep(wf());
    expect(next.steps.map((s) => s.id)).toEqual(["a", "b", "step-3"]);
    expect(next.steps[2]).toMatchObject({ model: { name: "m" }, output: { type: "text" }, maxAttempts: 3 });
    expect(next.steps[2]!.instruction).toBe("");
    // Only the instruction is left to write.
    const filled = { ...next, steps: next.steps.map((s) => ({ ...s, instruction: s.instruction || "Do it." })) };
    expect(WorkflowSchema.safeParse(filled).success).toBe(true);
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

describe("draftProblems", () => {
  it("reports an empty instruction on its Step, in place of what the server said about the file", () => {
    const next = addStep(wf());
    const saved = [{ rule: "invalid-file" as const, message: "steps.2.instruction: Too small" }];
    expect(draftProblems(next, saved)).toMatchObject([
      { step: "step-3", message: 'Step "step-3" has no instruction.' },
    ]);
  });

  it("names the folded section that holds each problem", () => {
    const w = addEval(wf(), "a");
    const broken = patchEval(w, "a", "eval-1", { rubric: "" });
    const saved = [
      { rule: "invalid-read" as const, step: "a", message: "r" },
      { rule: "guard-without-schema" as const, transition: { from: "a", to: "b" }, message: "g" },
    ];
    expect(sectionsWithProblems(draftProblems(broken, saved), "a")).toEqual(new Set(["evals", "reads", "output"]));
    expect(sectionsWithProblems(draftProblems(broken, saved), "b")).toEqual(new Set());
  });
});

describe("runInputsSection", () => {
  it("summarises the Run Inputs by their names", () => {
    expect(runInputsSection(wf(), [])).toEqual({ summary: "None", problem: false });
    const two = patchInput(addInput(addInput(wf())), 0, { name: "topic" });
    expect(runInputsSection(two, [])).toEqual({ summary: "topic, input-2", problem: false });
    expect(runInputsSection(patchInput(two, 1, { name: "" }), []).summary).toBe("topic, (unnamed)");
  });

  it("has a problem when a Run Input does, whether typed or found in the saved file", () => {
    const typed = patchInput(addInput(wf()), 0, { name: "" });
    expect(runInputsSection(typed, draftProblems(typed, [])).problem).toBe(true);
    const saved = [{ rule: "invalid-input" as const, input: "x", message: 'Duplicate input "x"' }];
    expect(runInputsSection(wf(), draftProblems(wf(), saved)).problem).toBe(true);
    const elsewhere = addStep(wf());
    expect(runInputsSection(elsewhere, draftProblems(elsewhere, [])).problem).toBe(false);
  });
});

describe("saveBlocker", () => {
  it("names the Steps with no instruction, and is silent otherwise", () => {
    const w = wf();
    expect(saveBlocker(w)).toBeNull();
    const one = addStep(w);
    expect(saveBlocker(one)).toBe(`Can't save: ${one.steps.at(-1)!.id} has no instruction.`);
    expect(saveBlocker(addStep(one))).toMatch(/^Can't save: Steps .+, .+ have no instruction\.$/);
  });
});
