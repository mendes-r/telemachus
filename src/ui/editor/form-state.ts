import type { WorkflowProblem } from "../../engine/validation.js";
import {
  DEFAULT_MAX_TURNS,
  type Eval,
  type RunInputDecl,
  type Step,
  type Workflow,
  WorkflowSchema,
} from "../../engine/workflow-schema.js";
import { autoLayout, COLUMN, freeSpot } from "./step-box.js";

/** Pure edits behind the Step, Transition and Workflow panels. Each returns a new Workflow. */

type Guard = Workflow["transitions"][number]["guard"];

export function patchStep(wf: Workflow, stepId: string, patch: Partial<Step>): Workflow {
  return { ...wf, steps: wf.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)) };
}

const withList = (list: string[], value: string, on: boolean) =>
  on ? (list.includes(value) ? list : [...list, value]) : list.filter((x) => x !== value);

/** How a Step loads a skill: before it begins (Required Skill) or on demand (Available Skill). */
export type SkillLoading = "required" | "available";

/** Attaches the skill with that loading, once, or removes it when there is none. */
export function setSkill(wf: Workflow, stepId: string, name: string, loading: SkillLoading | undefined): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  return patchStep(wf, stepId, {
    skills: {
      required: withList(step.skills.required, name, loading === "required"),
      available: withList(step.skills.available, name, loading === "available"),
    },
  });
}

export function toggleMcpTool(
  wf: Workflow,
  stepId: string,
  ref: { server: string; tool: string },
  on: boolean,
): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  const rest = step.mcpTools.filter((t) => !(t.server === ref.server && t.tool === ref.tool));
  return patchStep(wf, stepId, { mcpTools: on ? [...rest, { server: ref.server, tool: ref.tool }] : rest });
}

/** One glob per line, blanks dropped. */
export function parsePaths(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Undefined removes the grant. No paths means the whole worktree, as the schema defaults. */
export function setFiles(
  wf: Workflow,
  stepId: string,
  access: { write: boolean; paths: string[] } | undefined,
): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  const { files: _drop, ...rest } = step;
  const next: Step = access
    ? { ...rest, files: { write: access.write, paths: access.paths.length ? access.paths : ["**"] } }
    : rest;
  return { ...wf, steps: wf.steps.map((s) => (s.id === stepId ? next : s)) };
}

export function parseJsonSchemaText(
  text: string,
): { ok: true; schema: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null || Array.isArray(v))
      return { ok: false, error: "A JSON schema must be an object." };
    return { ok: true, schema: v as Record<string, unknown> };
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${(e as Error).message}` };
  }
}

export function toggleRead(wf: Workflow, stepId: string, readId: string, on: boolean): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  return step ? patchStep(wf, stepId, { reads: withList(step.reads, readId, on) }) : wf;
}

/** Why `text` can't be the id of the Step `stepId`, or null if it can. */
export function stepIdProblem(wf: Workflow, stepId: string, text: string): string | null {
  if (text === "") return "A Step id can't be empty.";
  if (wf.steps.some((s) => s.id !== stepId && s.id === text)) return `Another Step is already called "${text}".`;
  return null;
}

/** Why `text` can't be the id of the Eval `evalId` on the Step `stepId`, or null if it can. */
export function evalIdProblem(wf: Workflow, stepId: string, evalId: string, text: string): string | null {
  if (text === "") return "An Eval id can't be empty.";
  const step = wf.steps.find((s) => s.id === stepId);
  if (step?.evals.some((e) => e.id !== evalId && e.id === text))
    return `Another Eval on this Step is already called "${text}".`;
  return null;
}

/** Renames a Step and everything that refers to it by id. */
export function renameStep(wf: Workflow, from: string, to: string): Workflow {
  if (from === to) return wf;
  const layout = wf.layout && Object.fromEntries(Object.entries(wf.layout).map(([k, v]) => [k === from ? to : k, v]));
  const next: Workflow = {
    ...wf,
    steps: wf.steps.map((s) => ({
      ...s,
      id: s.id === from ? to : s.id,
      reads: s.reads.map((r) => (r === from ? to : r)),
    })),
    transitions: wf.transitions.map((t) => ({
      ...t,
      from: t.from === from ? to : t.from,
      to: t.to === from ? to : t.to,
    })),
  };
  if (layout) next.layout = layout;
  return next;
}

export function addEval(wf: Workflow, stepId: string): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  let n = step.evals.length + 1;
  while (step.evals.some((e) => e.id === `eval-${n}`)) n++;
  const created: Eval = {
    id: `eval-${n}`,
    type: "judge",
    rubric: "Describe what a good Output looks like.",
    model: { ...step.model },
  };
  return patchStep(wf, stepId, { evals: [...step.evals, created] });
}

export function patchEval(wf: Workflow, stepId: string, evalId: string, patch: Partial<Eval>): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  return step
    ? patchStep(wf, stepId, { evals: step.evals.map((e) => (e.id === evalId ? ({ ...e, ...patch } as Eval) : e)) })
    : wf;
}

export function removeEval(wf: Workflow, stepId: string, evalId: string): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  return step ? patchStep(wf, stepId, { evals: step.evals.filter((e) => e.id !== evalId) }) : wf;
}

export function setGuard(wf: Workflow, from: string, to: string, guard: Guard): Workflow {
  return {
    ...wf,
    transitions: wf.transitions.map((t) => {
      if (t.from !== from || t.to !== to) return t;
      const { guard: _drop, ...rest } = t;
      return guard ? { ...rest, guard } : rest;
    }),
  };
}

export type StepSection = "output" | "reads" | "limits" | "evals";

/** A problem to report, and for a value that breaks the file's schema, the Step field that holds it. */
export type DraftProblem = WorkflowProblem & { field?: string };

/** What in the draft breaks the Workflow file's schema, for example an empty instruction. */
export function schemaProblems(wf: Workflow): DraftProblem[] {
  const parsed = WorkflowSchema.safeParse(wf);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const [top, index, ...rest] = issue.path;
    const step = top === "steps" && typeof index === "number" ? wf.steps[index]?.id : undefined;
    if (step === undefined)
      return {
        rule: "invalid-file",
        field: String(top ?? ""),
        message: `${issue.path.join(".") || "(root)"}: ${issue.message}`,
      };
    const field = String(rest[0]);
    const message =
      field === "instruction"
        ? `Step "${step}" has no instruction.`
        : `Step "${step}": ${rest.join(".")}: ${issue.message}`;
    return { rule: "invalid-file", step, field, message };
  });
}

/**
 * Why the draft can't be saved, or null if it can. A file with an empty instruction fails the schema and would reopen
 * as "not a valid Workflow", so it is not written.
 */
export function saveBlocker(wf: Workflow): string | null {
  const ids = schemaProblems(wf)
    .filter((p) => p.field === "instruction")
    .map((p) => p.step);
  if (ids.length === 0) return null;
  const who = ids.length === 1 ? `${ids[0]} has` : `Steps ${ids.join(", ")} have`;
  return `Can't save: ${who} no instruction.`;
}

/**
 * The problems of the draft: what the server found in the saved file, with what breaks the schema worked out from the
 * draft itself, so it is reported as soon as it is typed and goes as soon as it is fixed.
 */
export function draftProblems(wf: Workflow, saved: WorkflowProblem[]): DraftProblem[] {
  return [...schemaProblems(wf), ...saved.filter((p) => p.rule !== "invalid-file")];
}

/** The folded Run Inputs section: their names, and whether one of them has something wrong. */
export function runInputsSection(wf: Workflow, problems: DraftProblem[]): { summary: string; problem: boolean } {
  return {
    summary: wf.inputs.map((i) => i.name || "(unnamed)").join(", ") || "None",
    problem: problems.some((p) => p.rule === "invalid-input" || p.field === "inputs"),
  };
}

/** The folded sections of a Step's panel that have something wrong in them. */
export function sectionsWithProblems(problems: DraftProblem[], stepId: string): Set<StepSection> {
  const out = new Set<StepSection>();
  for (const p of problems) {
    // A Guard that needs a schema is put right in the source Step's Output.
    if (p.rule === "guard-without-schema" && p.transition?.from === stepId) out.add("output");
    if (p.step !== stepId) continue;
    if (p.rule === "branch-without-next" || p.field === "output") out.add("output");
    if (p.rule === "invalid-read" || p.field === "reads") out.add("reads");
    if (p.field === "maxAttempts" || p.field === "maxTurns" || p.field === "onExhausted") out.add("limits");
    if (p.field === "evals") out.add("evals");
  }
  return out;
}

/** Appends a Step with an unused id. It uses the model of the last Step, or a default one for the first. */
export function addStep(wf: Workflow): Workflow {
  let n = wf.steps.length + 1;
  while (wf.steps.some((s) => s.id === `step-${n}`)) n++;
  const model = wf.steps[wf.steps.length - 1]?.model ?? { provider: "anthropic" as const, name: "claude-sonnet-4-5" };
  const step: Step = {
    id: `step-${n}`,
    instruction: "",
    model,
    mcpTools: [],
    reads: [],
    output: { type: "text" },
    evals: [],
    maxAttempts: 3,
    maxTurns: DEFAULT_MAX_TURNS,
    onExhausted: "fail",
    skills: { required: [], available: [] },
  };
  return { ...wf, steps: [...wf.steps, step] };
}

/**
 * Adds a Step with a Transition to it from `from`, drawn at `position`. `drawn` is where the other Steps are on the
 * canvas now: it is saved too, so that the new Transition doesn't move a Step the file records no position for.
 */
export function addStepAfter(
  wf: Workflow,
  from: string,
  position: { x: number; y: number },
  drawn: NonNullable<Workflow["layout"]>,
): Workflow {
  const next = addStep(wf);
  const to = next.steps[next.steps.length - 1]!.id;
  return {
    ...next,
    transitions: [...next.transitions, { from, to }],
    layout: { ...drawn, ...wf.layout, [to]: position },
  };
}

/**
 * What a button adds: with a Step `from`, what dragging from its output dot does, the new Step placed beside it;
 * without, a bare Step. Either way it covers no other Step.
 */
export function addStepByButton(wf: Workflow, from?: string): Workflow {
  const drawn = { ...autoLayout(wf), ...wf.layout };
  const source = from === undefined ? undefined : drawn[from];
  if (source) return addStepAfter(wf, from!, freeSpot(wf, drawn, { x: source.x + COLUMN, y: source.y }), drawn);
  const next = addStep(wf);
  // With no saved positions the automatic layout already keeps Steps apart.
  if (!wf.layout) return next;
  const { id } = next.steps[next.steps.length - 1]!;
  return { ...next, layout: { ...wf.layout, [id]: freeSpot(wf, drawn, autoLayout(next)[id]!) } };
}

export function addInput(wf: Workflow): Workflow {
  let n = wf.inputs.length + 1;
  while (wf.inputs.some((i) => i.name === `input-${n}`)) n++;
  return { ...wf, inputs: [...wf.inputs, { name: `input-${n}`, type: "string", required: true }] };
}

export function patchInput(wf: Workflow, index: number, patch: Partial<RunInputDecl>): Workflow {
  return { ...wf, inputs: wf.inputs.map((i, k) => (k === index ? { ...i, ...patch } : i)) };
}

export function removeInput(wf: Workflow, index: number): Workflow {
  return { ...wf, inputs: wf.inputs.filter((_, k) => k !== index) };
}

/**
 * Every schema field a panel edits, by object. A test compares this with the zod schemas, so a field
 * added to the Workflow schema fails until a panel (and this list) covers it.
 */
export const PANEL_FIELDS = {
  workflow: ["name", "inputs", "layout", "steps", "transitions"],
  input: ["name", "type", "description", "required"],
  step: [
    "files",
    "shell",
    "id",
    "instruction",
    "mcpTools",
    "reads",
    "output",
    "evals",
    "maxAttempts",
    "maxTurns",
    "onExhausted",
    "model",
    "skills",
  ],
  files: ["write", "paths"],
  mcpTool: ["server", "tool"],
  eval: ["id", "type", "rubric", "model"],
  transition: ["from", "to", "guard"],
  guards: ["output-schema", "operator-approval"],
} as const;
