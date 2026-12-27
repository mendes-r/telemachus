import type { McpServerResource } from "./mcp.js";
import { comesBackTo, connectedPieces, modelChanged } from "./bound-shape.js";
import { couldChangeFiles, parallelPathsFrom, type ParallelPaths } from "./parallel-paths.js";
import { resolveModel, type ModelProfile } from "./model-profile.js";
import {
  decidingField,
  decidingValues,
  FIELD_NAME,
  fieldNames,
  handedOn,
  handsOnIgnored,
  transitionsFrom,
} from "./output-fields.js";
import { type ContextBound, type ItemField, type OutputField, type Step, type Workflow } from "./workflow-schema.js";

export type ProblemRule =
  | "duplicate-step"
  | "missing-instruction"
  | "unknown-step"
  | "duplicate-transition"
  | "invalid-field"
  | "unreachable-step"
  | "loop-without-exit"
  | "undecided-branch"
  | "invalid-parallel-paths"
  | "unsupported-parallel-paths"
  | "unknown-handed-on-field"
  | "invalid-input"
  | "unknown-skill"
  | "unknown-mcp-server"
  | "mcp-needs-setup"
  | "mcp-server-unavailable"
  | "unknown-mcp-tool"
  | "unknown-model-profile"
  | "unusable-model-profile"
  | "invalid-file"
  | "invalid-context-bound";

/** A problem with a Workflow, tied to the Step, Transition or Run Input it concerns. */
export interface WorkflowProblem {
  rule: ProblemRule;
  /** What is wrong, in Telemachus's words and the Workflow's names. This much may be sent to a model. */
  message: string;
  /**
   * What explains it, taken from `.mcp.json`, `.env` or another program's error output, any of which can hold a
   * secret. The Designer reads it after `message`. It is never sent to a model, so it is never written into `message`.
   */
  detail?: string;
  step?: string;
  /** The Output Field of `step` it concerns, as its path: `name`, or `list.name` for a field of a list's items. */
  field?: string;
  transition?: { from: string; to: string };
  input?: string;
  /** The Model Profile it concerns, by name. */
  modelProfile?: string;
  /** Why that Model Profile can't be used on this machine, without the Step it was found at. */
  reason?: string;
}

/** All of a problem, for a person to read. */
export const problemText = ({ message, detail }: { message: string; detail?: string }) =>
  detail ? `${message}: ${detail}` : message;

/** An `unusable-model-profile` problem as a Run refuses to start on it: the Model Profile and why it can't be used. */
export const unusableProfileText = (p: Pick<WorkflowProblem, "modelProfile" | "reason" | "detail">) =>
  `Model Profile "${p.modelProfile}": ${problemText({ message: p.reason!, detail: p.detail })}`;

export interface ValidationResult {
  valid: boolean;
  problems: WorkflowProblem[];
}

/** What a Workflow's references are checked against. Omit to check only the Workflow itself. */
export interface ValidationInventory {
  skills: string[];
  /** The Workspace's Model Profiles. Omit to leave the names Steps use unchecked. */
  modelProfiles?: ModelProfile[];
  /** Why the file of Model Profiles can't be read, if it can't. */
  modelProfilesProblem?: string;
  /** Why a Model Profile can't be used (no key, not signed in, model not offered), by its name. */
  unusableProfiles?: Record<string, { problem: string; detail?: string }>;
  /** `tools` is undefined when the server was not started: its tools are then checked when a Run starts it. */
  mcpServers: (Omit<McpServerResource, "tools"> & { tools?: McpServerResource["tools"] })[];
}

const INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** What is wrong with the names and options of a Step's Output fields, each with the path of the field it concerns. */
function fieldProblems(step: Step): { message: string; field: string }[] {
  const problems: { message: string; field: string }[] = [];
  const check = (fields: (OutputField | ItemField)[], inside: string) => {
    const seen = new Set<string>();
    for (const field of fields) {
      const path = `${inside}${field.name}`;
      const add = (message: string) => problems.push({ message, field: path });
      const label = `Step "${step.id}": Output field "${path}"`;
      if (field.name === "") add(`Step "${step.id}" has an Output field with no name`);
      else if (!FIELD_NAME.test(field.name))
        add(`${label} must start with a letter or underscore and use only letters, digits, "_" and "-"`);
      else if (seen.has(field.name)) add(`${label} is declared twice`);
      seen.add(field.name);
      if (field.type === "choice" || field.type === "choices") {
        const options = field.options ?? [];
        if (options.length === 0) add(`${label} is a choice with no options`);
        else if (options.includes("")) add(`${label} has an empty option`);
        else if (new Set(options).size < options.length) add(`${label} lists an option twice`);
      }
      if ("fields" in field && field.type === "list" && field.fields) check(field.fields, `${field.name}.`);
    }
  };
  check(step.output.fields, "");
  return problems;
}

/**
 * Why `text` can't be the id of the Step `stepId`, or null if it can. Builder mode refuses such a rename before it
 * reaches the Workflow, since Transitions, layout and Context Bounds refer to Steps by id.
 */
export function stepIdProblem(wf: Workflow, stepId: string, text: string): string | null {
  if (text === "") return "A Step needs a name.";
  if (wf.steps.some((s) => s.id !== stepId && s.id === text)) return `Another Step is already called "${text}".`;
  return null;
}

/** What is wrong with one Context Bound of a Workflow: its size, its Steps, its Provider, its shape. */
export function boundProblems(wf: Workflow, bound: ContextBound, profiles: readonly ModelProfile[]): string[] {
  const problems: string[] = [];
  const ids = new Set(wf.steps.map((s) => s.id));
  const label = `Context Bound "${bound.name ?? bound.id}"`;
  const members = [...new Set(bound.steps)];
  if (members.length < 2) problems.push(`${label} must hold at least two Steps`);
  for (const id of members) {
    if (!ids.has(id)) problems.push(`${label} names unknown Step "${id}"`);
    else if ((wf.contextBounds ?? []).some((b) => b.id !== bound.id && b.steps.includes(id)))
      problems.push(`Step "${id}" is in more than one Context Bound`);
  }
  const known = members.filter((id) => ids.has(id));
  // One host's transcript (tool calls, results) can't be replayed faithfully into another.
  const inside = wf.steps.filter((s) => members.includes(s.id));
  const providers = [...new Set(inside.flatMap((s) => resolveModel(profiles, s.model)?.provider ?? []))];
  if (providers.length > 1)
    problems.push(
      `${label} mixes Providers (${providers.join(", ")}): every Step in a bound must use the same Provider`,
    );
  // Connected when Transitions between its own Steps join them all, in either direction.
  if (known.length >= 2 && known.length === members.length && connectedPieces(wf.transitions, known).length > 1)
    problems.push(`${label} is not connected: its Steps must be joined by Transitions between them`);
  return problems;
}

/** A field that decides between several Transitions must be able to, with every value leading somewhere. */
function branchProblems(wf: Workflow, step: Step): WorkflowProblem[] {
  const rule = "undecided-branch";
  // Without one, all are taken.
  if (step.decidedBy === undefined) return [];
  const field = decidingField(step);
  if (!field)
    return [
      {
        rule,
        step: step.id,
        message: `Step "${step.id}": "${step.decidedBy}" can't decide which Transitions are taken: choose a required Choice, Choices or Yes/no field of the Step`,
      },
    ];
  const problems: WorkflowProblem[] = [];
  const values = decidingValues(field);
  const out = transitionsFrom(wf, step.id);
  for (const value of values)
    if (!out.some((t) => t.when?.includes(value)))
      problems.push({
        rule,
        step: step.id,
        message: `Step "${step.id}": no Transition is taken when ${field.name} ${field.type === "choices" ? "includes" : "is"} "${value}"`,
      });
  for (const t of out) {
    const transition = { from: t.from, to: t.to };
    const unknown = t.when?.find((v) => !values.includes(v));
    if (unknown !== undefined)
      problems.push({
        rule,
        transition,
        message: `Transition ${t.from} -> ${t.to} names "${unknown}", which ${field.name} can't be`,
      });
    else if (!t.when?.length)
      problems.push({
        rule,
        transition,
        message: `Transition ${t.from} -> ${t.to} is never taken: give it a value of ${field.name}`,
      });
  }
  return problems;
}

/** Why Parallel Paths are refused while a Run can't start them, and how to do without. */
function unsupportedPaths(step: Step): WorkflowProblem {
  const field = decidingField(step);
  const instead = !field
    ? "choose the Choice or Yes/no field that decides which one is taken"
    : field.type === "choices"
      ? "decide with a Choice or Yes/no field, which picks one"
      : `send each value of ${field.name} to one Transition only`;
  return {
    rule: "unsupported-parallel-paths",
    step: step.id,
    message: `Step "${step.id}" can take several Transitions at once, and Parallel Paths are not supported yet: ${instead}`,
  };
}

/** `"a"`, `"a" and "b"`, `"a", "b" and "c"`. */
function named(ids: string[]): string {
  const quoted = ids.map((id) => `"${id}"`);
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}

/** Why the Parallel Paths a Step starts could not run, or not come together (ADR 0024, ADR 0025). */
function parallelProblems(wf: Workflow, { from, paths, joining }: ParallelPaths): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const rule = "invalid-parallel-paths";
  const add = (step: string, message: string) => problems.push({ rule, step, message });
  const pathOf = (first: string) => `the Parallel Path from "${from}" to "${first}"`;
  const firsts = paths.map((p) => p.first);
  /** The paths a Step is in, by their first Steps. */
  const pathsWith = (id: string) => paths.filter((p) => p.steps.includes(id)).map((p) => p.first);
  const inPaths = wf.steps.filter((s) => pathsWith(s.id).length > 0);

  if (joining === undefined)
    add(
      from,
      `Step "${from}" starts Parallel Paths at ${named(firsts)} that meet at no Step: every way out of each must lead to the same Joining Step`,
    );
  else
    for (const { first, steps } of paths) {
      for (const id of steps)
        if (transitionsFrom(wf, id).length === 0)
          add(
            id,
            `Step "${id}" ends the Run inside ${pathOf(first)}: every way out of it must lead to the Joining Step "${joining}"`,
          );
      for (const t of wf.transitions)
        if (t.to === from && (steps.includes(t.from) || (first === from && t.from === from)))
          problems.push({
            rule,
            transition: { from: t.from, to: t.to },
            message: `Transition ${t.from} -> ${t.to} leaves ${pathOf(first)} for the Step that started it: every way out of it must lead to the Joining Step "${joining}"`,
          });
    }

  // Without a Joining Step the paths have no end to tell them apart by, and that was said.
  if (joining !== undefined) {
    for (const { id } of inPaths) {
      const within = pathsWith(id);
      if (within.length > 1)
        add(
          id,
          `Step "${id}" is in more than one Parallel Path of Step "${from}": those that start at ${named(within)}`,
        );
    }
    for (const t of wf.transitions) {
      const [first] = pathsWith(t.to);
      if (first === undefined || pathsWith(t.from).length > 0 || (t.from === from && firsts.includes(t.to))) continue;
      problems.push({
        rule,
        transition: { from: t.from, to: t.to },
        message: `Transition ${t.from} -> ${t.to} enters ${pathOf(first)}, which only its own Transition ${from} -> ${first} may do`,
      });
    }
    const start = wf.steps[0]!.id;
    const [startsIn] = pathsWith(start);
    if (startsIn !== undefined)
      add(
        start,
        `Step "${start}" is where a Run starts, so it can't be in ${pathOf(startsIn)}: only "${from}" may start that`,
      );
    if (transitionsFrom(wf, from).some((t) => t.to === joining))
      problems.push({
        rule,
        transition: { from, to: joining },
        message: `Transition ${from} -> ${joining} leads straight to the Joining Step of the Parallel Paths "${from}" starts: remove it, and have a path hand on what "${joining}" needs`,
      });
    for (const { id } of inPaths)
      if (parallelPathsFrom(wf, id))
        add(id, `Step "${id}" is in ${pathOf(pathsWith(id)[0]!)}, so it can't start Parallel Paths of its own`);
    for (const bound of wf.contextBounds ?? []) {
      const members = bound.steps.filter((id) => wf.steps.some((s) => s.id === id));
      if (members.every((id) => pathsWith(id).length === 0)) continue;
      if (paths.some((p) => members.every((id) => p.steps.includes(id)))) continue;
      problems.push({
        rule: "invalid-context-bound",
        message: `Context Bound "${bound.name ?? bound.id}" holds ${named(members)}, which are not all in one Parallel Path of Step "${from}": it must lie wholly in one, or wholly outside them all`,
      });
    }
    const changing = paths.filter((p) => inPaths.some((s) => p.steps.includes(s.id) && couldChangeFiles(s)));
    if (changing.length > 1 && !wf.steps.find((s) => s.id === joining)?.files?.write)
      add(
        joining,
        `Joining Step "${joining}" must be able to write files: the Parallel Paths that start at ${named(changing.map((p) => p.first))} could each change files, and it settles their conflicts`,
      );
  }
  return problems;
}

/** The names in a `handsOn` that applies which its source Step doesn't declare. */
function handsOnProblems(wf: Workflow): WorkflowProblem[] {
  return wf.transitions.flatMap(({ from, to, handsOn }) => {
    const source = wf.steps.find((s) => s.id === from);
    if (!source || handsOnIgnored(wf, from, to)) return [];
    const declared = fieldNames(source);
    return (handsOn ?? [])
      .filter((name) => !declared.includes(name))
      .map((name) => ({
        rule: "unknown-handed-on-field" as const,
        transition: { from, to },
        message: `Transition ${from} -> ${to} hands on "${name}", which Step "${from}" doesn't declare`,
      }));
  });
}

/** What is wrong with the Model Profile a Step names: none, unknown, or unusable here. */
function modelProblems(step: Step, inventory: ValidationInventory): WorkflowProblem[] {
  if (!inventory.modelProfiles) return [];
  const resolved = resolveModel(inventory.modelProfiles, step.model);
  if (!resolved)
    return [
      {
        rule: "unknown-model-profile",
        step: step.id,
        ...(step.model ? { modelProfile: step.model } : {}),
        message: step.model
          ? `Step "${step.id}" names Model Profile "${step.model}", which this Workspace does not define`
          : `Step "${step.id}" has no Model Profile: pick one`,
        ...(inventory.modelProfilesProblem ? { detail: inventory.modelProfilesProblem } : {}),
      },
    ];
  const unusable = inventory.unusableProfiles?.[resolved.profile];
  if (!unusable) return [];
  return [
    {
      rule: "unusable-model-profile",
      step: step.id,
      modelProfile: resolved.profile,
      reason: unusable.problem,
      message: `Step "${step.id}" uses Model Profile "${resolved.profile}", which can't be used: ${unusable.problem}`,
      detail: unusable.detail,
    },
  ];
}

/**
 * Checks everything about a Workflow that can be known before it runs. Pure: never starts anything. `profiles` say
 * what the Steps' Model Profiles stand for, for the rules that compare models. A Workflow that starts Parallel Paths is
 * refused unless `allowParallelPaths` is set, which only tests do.
 */
export function validateWorkflow(
  wf: Workflow,
  inventory?: ValidationInventory,
  profiles: readonly ModelProfile[] = inventory?.modelProfiles ?? [],
  { allowParallelPaths = false }: { allowParallelPaths?: boolean } = {},
): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const add = (p: WorkflowProblem) => problems.push(p);

  const seenInputs = new Set<string>();
  for (const input of wf.inputs) {
    if (!INPUT_NAME.test(input.name))
      add({
        rule: "invalid-input",
        input: input.name,
        message: `Input "${input.name}" must start with a letter or underscore and use only letters, digits, "_" and "-"`,
      });
    if (seenInputs.has(input.name))
      add({ rule: "invalid-input", input: input.name, message: `Duplicate input "${input.name}"` });
    seenInputs.add(input.name);
  }

  const ids = new Set<string>();
  for (const step of wf.steps) {
    if (ids.has(step.id)) add({ rule: "duplicate-step", step: step.id, message: `Two Steps are named "${step.id}"` });
    ids.add(step.id);
    if (step.instruction.trim() === "")
      add({
        rule: "missing-instruction",
        step: step.id,
        message: `Step "${step.id}" has no instruction: write what it should do`,
      });
  }

  const out = new Map<string, string[]>();
  for (const t of wf.transitions) {
    const transition = { from: t.from, to: t.to };
    for (const side of ["from", "to"] as const)
      if (!ids.has(t[side]))
        add({
          rule: "unknown-step",
          transition,
          message: `Unknown step "${t[side]}" in Transition ${t.from} -> ${t.to}`,
        });
    const targets = out.get(t.from) ?? [];
    if (targets.includes(t.to))
      add({ rule: "duplicate-transition", transition, message: `Duplicate Transition from "${t.from}" to "${t.to}"` });
    out.set(t.from, [...targets, t.to]);
  }

  const reach = (from: string) => {
    const seen = new Set<string>();
    const todo = [from];
    for (let id = todo.pop(); id !== undefined; id = todo.pop())
      for (const n of out.get(id) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        todo.push(n);
      }
    return seen;
  };
  const fromFirst = reach(wf.steps[0]!.id);
  fromFirst.add(wf.steps[0]!.id);
  for (const step of wf.steps) {
    if (!fromFirst.has(step.id))
      add({
        rule: "unreachable-step",
        step: step.id,
        message: `Step "${step.id}" is not reachable by Transitions from the first Step`,
      });
    else if (![step.id, ...reach(step.id)].some((id) => (out.get(id) ?? []).length === 0))
      add({
        rule: "loop-without-exit",
        step: step.id,
        message: `Step "${step.id}" is in a loop with no exit: no path leads to a Step that ends the Run`,
      });
    for (const { message, field } of fieldProblems(step)) add({ rule: "invalid-field", step: step.id, field, message });
    if ((out.get(step.id) ?? []).length > 1) for (const p of branchProblems(wf, step)) add(p);
  }

  // Paths through a Step that isn't there, or is there twice, lead nowhere that can be judged.
  const sound = !problems.some((p) => p.rule === "unknown-step" || p.rule === "duplicate-step");
  for (const step of wf.steps) {
    const parallel = parallelPathsFrom(wf, step.id);
    if (!parallel) continue;
    if (!allowParallelPaths) add(unsupportedPaths(step));
    else if (sound) for (const p of parallelProblems(wf, parallel)) add(p);
  }

  for (const p of handsOnProblems(wf)) add(p);

  for (const step of wf.steps) {
    const bound = step.keepsContext && wf.contextBounds?.find((b) => b.steps.includes(step.id));
    if (bound)
      add({
        rule: "invalid-context-bound",
        step: step.id,
        message: `Step "${step.id}" can't have a Kept Context of its own: it is in Context Bound "${bound.name ?? bound.id}", which decides what it remembers`,
      });
  }

  // A Step in two bounds is said once, though each of its bounds finds it.
  const told = new Set<string>();
  for (const bound of wf.contextBounds ?? [])
    for (const message of boundProblems(wf, bound, profiles))
      if (!told.has(message)) {
        told.add(message);
        add({ rule: "invalid-context-bound", message });
      }

  if (inventory) {
    const skills = new Set(inventory.skills);
    const servers = new Map(inventory.mcpServers.map((s) => [s.name, s]));
    for (const step of wf.steps) {
      for (const p of modelProblems(step, inventory)) add(p);
      for (const name of [...step.skills.required, ...step.skills.available])
        if (!skills.has(name))
          add({
            rule: "unknown-skill",
            step: step.id,
            message: `Step "${step.id}" uses skill "${name}", which is not in the Inventory`,
          });
      for (const { server, tool } of step.mcpTools) {
        const found = servers.get(server);
        if (!found)
          add({
            rule: "unknown-mcp-server",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which is not defined in this Workspace`,
          });
        else if (found.status === "needs-setup")
          add({
            rule: "mcp-needs-setup",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which needs setup`,
            detail: found.reason,
          });
        else if (found.status !== "available")
          add({
            rule: "mcp-server-unavailable",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which is ${found.status}`,
            detail: found.reason,
          });
        else if (found.tools && !found.tools.some((t) => t.name === tool))
          add({
            rule: "unknown-mcp-tool",
            step: step.id,
            message: `Step "${step.id}" uses MCP tool "${tool}", which server "${server}" does not offer`,
          });
      }
    }
  }
  return problems;
}

/** A non-blocking note on a Step, or on a whole Context Bound (its id): the Workflow can still run. */
export type WorkflowWarning = { message: string } & (
  { step: string; bound?: undefined } | { bound: string; step?: undefined }
);

export const MODEL_CHANGE_WARNING =
  "Different model from the previous Step in this Context Bound: it re-reads the whole context.";
export const MODEL_CHANGE_ON_RETURN_WARNING =
  "When the Run comes back into this Context Bound here, the Step that ran last in it may have used a different model: this Step then re-reads the whole context.";

/** What is worth knowing about a Workflow that does not stop it running. Pure, and fine on a Workflow with problems. */
export function workflowWarnings(wf: Workflow, profiles: readonly ModelProfile[]): WorkflowWarning[] {
  const warnings: WorkflowWarning[] = [];
  const model = (id: string) => resolveModel(profiles, wf.steps.find((s) => s.id === id)?.model);
  for (const bound of wf.contextBounds ?? []) {
    /** Whether `step`, running right after `last`, changes the model. */
    const changesAfter = (last: string, step: string) => {
      const [before, own] = [model(last), model(step)];
      return !!before && !!own && modelChanged(before, own);
    };
    for (const step of bound.steps) {
      if (warnings.some((w) => w.step === step)) continue;
      const inside = wf.transitions.filter((t) => t.to === step && bound.steps.includes(t.from));
      if (inside.some((t) => changesAfter(t.from, step))) warnings.push({ step, message: MODEL_CHANGE_WARNING });
      else if (
        bound.keepsContext &&
        bound.steps.some(
          (last) => changesAfter(last, step) && comesBackTo(wf.transitions, bound.steps, [last]).includes(step),
        )
      )
        warnings.push({ step, message: MODEL_CHANGE_ON_RETURN_WARNING });
    }
  }
  const keeps = "keeps its context between Visits, but no loop";
  for (const { id, keepsContext } of wf.steps)
    if (
      keepsContext &&
      !wf.contextBounds?.some((b) => b.steps.includes(id)) &&
      comesBackTo(wf.transitions, [id]).length === 0
    )
      warnings.push({ step: id, message: `Step "${id}" ${keeps} leads back to it, so this has no effect.` });
  for (const { id, name, keepsContext, steps } of wf.contextBounds ?? [])
    if (keepsContext && comesBackTo(wf.transitions, steps).length === 0)
      warnings.push({
        bound: id,
        message: `Context Bound "${name || id}" ${keeps} leaves it and comes back, so this has no effect.`,
      });
  return warnings;
}

/** The same kind of note on a Transition. */
export function transitionWarnings(wf: Workflow): { from: string; to: string; message: string }[] {
  return wf.transitions
    .filter(({ from, to }) => handedOn(wf, from, to)?.length === 0)
    .map(({ from, to }) => ({ from, to, message: `${from} hands nothing on to ${to}.` }));
}
