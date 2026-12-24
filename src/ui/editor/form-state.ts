import { sameName } from "../../engine/model-profile.js";
import { canDecide, decidingValues, fieldNames, transitionsFrom } from "../../engine/output-fields.js";
import {
  DEFAULT_MAX_TURNS,
  type FieldType,
  type OutputField,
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

/** Takes the Turn limit off, or puts the default limit back. */
export function setUnlimitedTurns(wf: Workflow, on: boolean): Workflow {
  return { ...wf, maxTurns: on ? "unlimited" : DEFAULT_MAX_TURNS };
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

/** `base_1`, `base_2`… whichever is not taken. */
export function unused(base: string, taken: string[]): string {
  let n = 1;
  while (taken.includes(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** The field as another type, without what only the old type had. */
export function retype(field: OutputField, type: FieldType): OutputField {
  const { options, fields, ...rest } = field;
  return {
    ...rest,
    type,
    ...(type === "choice" ? { options: options ?? [] } : {}),
    ...(type === "list" && fields ? { fields } : {}),
  };
}

type Transition = Workflow["transitions"][number];

const withWhen = ({ when: _drop, ...t }: Transition, when: string[]): Transition => (when.length ? { ...t, when } : t);

/** Rewrites the values on every Transition leaving a Step. */
const mapWhen = (wf: Workflow, stepId: string, map: (t: Transition) => string[]): Workflow => ({
  ...wf,
  transitions: wf.transitions.map((t) => (t.from === stepId ? withWhen(t, map(t)) : t)),
});

const withHandsOn = ({ handsOn: _drop, ...t }: Transition, handsOn: string[] | undefined): Transition =>
  handsOn ? { ...t, handsOn } : t;

/**
 * A selection as it is stored: in the order the Step declares its fields, and gone once it names every one of them,
 * which means the same. An empty one stays, also when the Step has no fields left.
 */
function selection(named: string[], declared: string[]): string[] | undefined {
  if (declared.length > 0 && declared.every((name) => named.includes(name))) return undefined;
  const unknown = named.filter((name) => !declared.includes(name));
  return [...new Set([...declared.filter((name) => named.includes(name)), ...unknown])];
}

/** Ticks or unticks a field in what a Transition hands on. */
export function setHandedOn(wf: Workflow, from: string, to: string, name: string, on: boolean): Workflow {
  const declared = fieldNames(wf.steps.find((s) => s.id === from));
  return {
    ...wf,
    transitions: wf.transitions.map((t) =>
      t.from === from && t.to === to
        ? // A name the Step doesn't declare has no box to untick, so it goes with the first change.
          withHandsOn(
            t,
            selection(
              withList(t.handsOn ?? declared, name, on).filter((n) => declared.includes(n)),
              declared,
            ),
          )
        : t,
    ),
  };
}

/**
 * Carries the selections on a Step's Transitions over an edit of its fields: a renamed field stays selected, a deleted
 * one is taken out, and an added one is selected. `changed` as in `setFields`.
 *
 * A selection is stored by name, so no edit in place may give a field a sibling's name: the name box withholds one.
 */
function carryHandsOn(
  wf: Workflow,
  stepId: string,
  before: OutputField[],
  after: OutputField[],
  changed?: number,
): Workflow {
  const renamed = changed !== undefined && before.length === after.length ? before[changed]?.name : undefined;
  const now = (name: string) => (name === renamed ? after[changed!]!.name : name);
  const old = before.map((f) => now(f.name));
  const declared = after.map((f) => f.name);
  const added = declared.filter((name) => !old.includes(name));
  const removed = old.filter((name) => !declared.includes(name));
  return {
    ...wf,
    transitions: wf.transitions.map((t) =>
      t.from === stepId && t.handsOn
        ? withHandsOn(t, selection([...t.handsOn.map(now).filter((n) => !removed.includes(n)), ...added], declared))
        : t,
    ),
  };
}

/**
 * Sets a Step's Output fields. The deciding field takes its Transitions along: `changed` says which field was edited in
 * place, so renaming it or one of its options keeps them. If it can no longer decide, or is removed, they are let go.
 */
export function setFields(wf: Workflow, stepId: string, fields: OutputField[], changed?: number): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  const next = carryHandsOn(patchStep(wf, stepId, { output: { fields } }), stepId, step.output.fields, fields, changed);
  const at = step.output.fields.findIndex((f) => f.name === step.decidedBy);
  if (step.decidedBy === undefined || at < 0) return next;
  const before = step.output.fields[at]!;
  const after = changed === at ? fields[at] : fields.find((f) => f.name === step.decidedBy);
  if (!after || !canDecide(after) || after.type !== before.type)
    return mapWhen(patchStep(next, stepId, { decidedBy: undefined }), stepId, () => []);
  const old = decidingValues(before);
  const values = decidingValues(after);
  // As many options as before, in a field edited in place, means one was renamed.
  const renamed = changed === at && after.type === "choice" && before.options?.length === after.options?.length;
  const now = (value: string) => (renamed ? after.options?.[before.options!.indexOf(value)] : value);
  return mapWhen(patchStep(next, stepId, { decidedBy: after.name }), stepId, (t) =>
    (t.when ?? []).flatMap((v) => (old.includes(v) ? (now(v) ?? []) : [])).filter((v) => renamed || values.includes(v)),
  );
}

/** Chooses the field that picks the Transition. A value named like a Step it leads to goes there straight away. */
export function setDecidedBy(wf: Workflow, stepId: string, name: string): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  const field = step?.output.fields.find((f) => f.name === name);
  if (!field || step!.decidedBy === name) return wf;
  const values = decidingValues(field);
  return mapWhen(patchStep(wf, stepId, { decidedBy: name }), stepId, (t) => values.filter((v) => v === t.to));
}

/** Sends one value of the deciding field to the Step `to`, and to no other. An empty `to` sends it nowhere. */
export function setRoute(wf: Workflow, stepId: string, value: string, to: string): Workflow {
  return mapWhen(wf, stepId, (t) => {
    const rest = (t.when ?? []).filter((v) => v !== value);
    return t.to === to ? [...rest, value] : rest;
  });
}

/**
 * Adds a choice with one option for each Step the Transitions lead to, already sent there. A free-text Step also gets a
 * text field, so that what it wrote still has somewhere to go.
 */
export function createDecisionField(wf: Workflow, stepId: string): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step) return wf;
  const targets = transitionsFrom(wf, stepId).map((t) => t.to);
  const fields = step.output.fields.length
    ? step.output.fields
    : [{ name: "summary", type: "text" as const, required: true }];
  const taken = fields.map((f) => f.name);
  const name = taken.includes("decision") ? unused("decision", taken) : "decision";
  const added = setFields(wf, stepId, [...fields, { name, type: "choice", options: targets, required: true }]);
  return setDecidedBy(added, stepId, name);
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

/** Gives a Step a Kept Context, or takes it away. Off is stored as no `keepsContext` field, like Shell. */
export function setKeepsContext(wf: Workflow, stepId: string, on: boolean): Workflow {
  const step = wf.steps.find((s) => s.id === stepId);
  if (!step || !!step.keepsContext === on) return wf;
  if (on) return patchStep(wf, stepId, { keepsContext: true });
  const { keepsContext: _drop, ...rest } = step;
  return { ...wf, steps: wf.steps.map((s) => (s.id === stepId ? rest : s)) };
}

/** The Workflow with every Step that names the Model Profile `from` naming `to` instead. */
export function renameModelProfile(wf: Workflow, from: string, to: string): Workflow {
  if (!wf.steps.some((s) => sameName(s.model, from))) return wf;
  return { ...wf, steps: wf.steps.map((s) => (sameName(s.model, from) ? { ...s, model: to } : s)) };
}

/** Appends a Step with an unused id, naming the Model Profile `model`: the Workspace default, where there is one. */
export function addStep(wf: Workflow, model = ""): Workflow {
  let n = wf.steps.length + 1;
  while (wf.steps.some((s) => s.id === `step-${n}`)) n++;
  const step: Step = {
    id: `step-${n}`,
    instruction: "Describe what this Step should do.",
    model,
    mcpTools: [],
    output: { fields: [] },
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
  workflow: ["name", "inputs", "layout", "steps", "transitions", "contextBounds", "maxAttempts", "maxTurns"],
  input: ["name", "type", "description", "required"],
  step: [
    "files",
    "shell",
    "questions",
    "keepsContext",
    "id",
    "instruction",
    "mcpTools",
    "output",
    "decidedBy",
    "model",
    "skills",
  ],
  field: ["name", "type", "description", "required", "options", "fields"],
  files: ["write", "paths"],
  mcpTool: ["server", "tool"],
  transition: ["from", "to", "when", "handsOn", "guard"],
  guards: ["operator-approval"],
} as const;
