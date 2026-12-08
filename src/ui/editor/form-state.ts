import {
  DEFAULT_MAX_TURNS,
  type Eval,
  type RunInputDecl,
  type Step,
  type Workflow,
} from "../../engine/workflow-schema.js";

/** Pure edits behind the Step, Transition and Workflow panels. Each returns a new Workflow. */

type Guard = Workflow["transitions"][number]["guard"];

export function patchStep(wf: Workflow, stepId: string, patch: Partial<Step>): Workflow {
  return { ...wf, steps: wf.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)) };
}

const withList = (list: string[], value: string, on: boolean) =>
  on ? (list.includes(value) ? list : [...list, value]) : list.filter((x) => x !== value);

export function toggleSkill(
  wf: Workflow,
  stepId: string,
  kind: "required" | "available",
  name: string,
  on: boolean,
): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  return patchStep(wf, stepId, { skills: { ...step.skills, [kind]: withList(step.skills[kind], name, on) } });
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

/** Takes a Step's Turn limit off, or puts the default limit back. */
export function setUnlimitedTurns(wf: Workflow, stepId: string, on: boolean): Workflow {
  return patchStep(wf, stepId, { maxTurns: on ? "unlimited" : DEFAULT_MAX_TURNS });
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
  if (wf.contextBounds)
    next.contextBounds = wf.contextBounds.map((b) => ({ ...b, steps: b.steps.map((s) => (s === from ? to : s)) }));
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

/** Something dragged out of the Inventory onto the canvas. */
export type Dropped =
  | { kind: "step" }
  | { kind: "skill"; name: string }
  | { kind: "tool"; server: string; tool: string }
  | { kind: "files"; write: boolean }
  | { kind: "shell" };

export type SkillKind = "required" | "available";

/**
 * Grants a dropped Resource to a Step. A skill is declared as `skillKind`, moving it if the Step declared it the other
 * way. File tools take the dropped access and keep the Step's path patterns.
 */
export function addResource(
  wf: Workflow,
  stepId: string,
  dropped: Dropped,
  skillKind: SkillKind = "required",
): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  switch (dropped.kind) {
    case "step":
      return wf;
    case "tool":
      return toggleMcpTool(wf, stepId, dropped, true);
    case "files":
      return setFiles(wf, stepId, { write: dropped.write, paths: step.files?.paths ?? [] });
    case "shell":
      return step.shell ? wf : patchStep(wf, stepId, { shell: true });
    case "skill": {
      if (step.skills[skillKind].includes(dropped.name)) return wf;
      const other: SkillKind = skillKind === "required" ? "available" : "required";
      return toggleSkill(toggleSkill(wf, stepId, other, dropped.name, false), stepId, skillKind, dropped.name, true);
    }
  }
}

/** Takes a skill off a Step, however it was declared. */
export function removeSkill(wf: Workflow, stepId: string, name: string): Workflow {
  return toggleSkill(toggleSkill(wf, stepId, "required", name, false), stepId, "available", name, false);
}

/** Takes the Shell tool off a Step. */
export function removeShell(wf: Workflow, stepId: string): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step?.shell) return wf;
  const { shell: _drop, ...rest } = step;
  return { ...wf, steps: wf.steps.map((s) => (s.id === stepId ? rest : s)) };
}

/** Lets a Step ask Operator Questions, or stops it. Off is stored as no `questions` field, like Shell. */
export function setQuestions(wf: Workflow, stepId: string, on: boolean): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step || !!step.questions === on) return wf;
  if (on) return patchStep(wf, stepId, { questions: true });
  const { questions: _drop, ...rest } = step;
  return { ...wf, steps: wf.steps.map((s) => (s.id === stepId ? rest : s)) };
}

/** Appends a Step with an unused id. It uses the model of the last Step, or a default one for the first. */
export function addStep(wf: Workflow): Workflow {
  let n = wf.steps.length + 1;
  while (wf.steps.some((s) => s.id === `step-${n}`)) n++;
  const model = wf.steps[wf.steps.length - 1]?.model ?? { provider: "anthropic" as const, name: "claude-sonnet-4-5" };
  const step: Step = {
    id: `step-${n}`,
    instruction: "Describe what this Step should do.",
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
  workflow: ["name", "inputs", "layout", "steps", "transitions", "contextBounds"],
  input: ["name", "type", "description", "required"],
  step: [
    "files",
    "shell",
    "questions",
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
