/**
 * What a Step's Output fields mean: the JSON Schema the model is given, and which Transitions a value takes.
 * Pure, and used by the engine and the editor alike.
 */
import type { ItemField, OutputField, Step, Workflow } from "./workflow-schema.js";

type Transition = Workflow["transitions"][number];

export const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The values a yes/no field takes, as a Transition's `when` names them. */
export const YES_NO = ["yes", "no"];

function fieldSchema(field: OutputField | ItemField): Record<string, unknown> {
  const about = field.description ? { description: field.description } : {};
  switch (field.type) {
    case "text":
      return { type: "string", ...about };
    case "number":
      return { type: "number", ...about };
    case "yes-no":
      return { type: "boolean", ...about };
    case "choice":
      return { type: "string", enum: field.options ?? [], ...about };
    case "choices":
      return {
        type: "array",
        items: { type: "string", enum: field.options ?? [] },
        minItems: 1,
        uniqueItems: true,
        ...about,
      };
    case "list": {
      const items = "fields" in field && field.fields?.length ? objectSchema(field.fields) : { type: "string" };
      return { type: "array", items, ...about };
    }
  }
}

/** The JSON Schema of an object holding `fields`. */
export function objectSchema(fields: (OutputField | ItemField)[]): Record<string, unknown> {
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((f) => [f.name, fieldSchema(f)])),
    required: fields.filter((f) => f.required).map((f) => f.name),
  };
}

/** Only a field that is always there and has a known set of values can pick Transitions. */
export const canDecide = (field: OutputField) =>
  field.required && (field.type === "choice" || field.type === "choices" || field.type === "yes-no");

/** The Transitions leaving a Step. */
export const transitionsFrom = (wf: Workflow, stepId: string) => wf.transitions.filter((t) => t.from === stepId);

/** The names of the Output Fields a Step declares, in order: none for free text, or without a Step. */
export const fieldNames = (step: Step | undefined): string[] => step?.output.fields.map((f) => f.name) ?? [];

/** The field that picks which of a Step's Transitions are taken, or undefined when none is set that can. */
export const decidingField = (step: Step): OutputField | undefined =>
  step.output.fields.find((f) => f.name === step.decidedBy && canDecide(f));

/** Every value a deciding field can take. */
export const decidingValues = (field: OutputField): string[] =>
  field.type === "yes-no" ? YES_NO : [...new Set((field.options ?? []).filter((o) => o !== ""))];

/** The values of its deciding field an Output holds, as a Transition's `when` names them: none when nothing decides. */
export function pickedValues(step: Step, output: string): string[] {
  const field = decidingField(step);
  if (!field) return [];
  let value: unknown;
  try {
    value = (JSON.parse(output) as Record<string, unknown>)[field.name];
  } catch {
    return [];
  }
  if (typeof value === "boolean") return [value ? "yes" : "no"];
  return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
}

/** What stands between a deciding field and a value that takes a Transition, in words. */
export const decidesBy = (field: Pick<OutputField, "type">) => (field.type === "choices" ? "includes" : "is");

/**
 * The Transitions a Step's Output takes, in the Workflow's order: all of them when no field decides, or when there is
 * only one. None when the Step ends the Run, or when its deciding field is unsuitable or has a value that takes none.
 */
function transitionsTaken(wf: Workflow, step: Step, output: string): Transition[] {
  const out = transitionsFrom(wf, step.id);
  if (out.length < 2 || step.decidedBy === undefined) return out;
  const picked = pickedValues(step, output);
  return out.filter((t) => t.when?.some((value) => picked.includes(value)));
}

/** The Steps a Step's Output leads to, as `transitionsTaken` has them. */
export const routeFor = (wf: Workflow, step: Step, output: string): string[] =>
  transitionsTaken(wf, step, output).map((t) => t.to);

/** Why a `handsOn` on a Transition is kept but has no effect, or undefined when it applies. */
export function handsOnIgnored(wf: Workflow, from: string, to: string): "one-transition" | "context-bound" | undefined {
  if (transitionsFrom(wf, from).length < 2) return "one-transition";
  if (wf.contextBounds?.some((b) => b.steps.includes(from) && b.steps.includes(to))) return "context-bound";
  return undefined;
}

/**
 * The Output Fields that `to` is narrowed to when it reads `from`'s Output, or undefined when it is handed everything.
 * Naming every declared field is the same as naming none.
 */
export function handedOn(wf: Workflow, from: string, to: string): string[] | undefined {
  const named = wf.transitions.find((t) => t.from === from && t.to === to)?.handsOn;
  if (!named || handsOnIgnored(wf, from, to)) return undefined;
  const declared = fieldNames(wf.steps.find((s) => s.id === from));
  if (named.length > 0 && declared.every((name) => named.includes(name))) return undefined;
  return declared.filter((name) => named.includes(name));
}

/** What `to` is given of `from`'s Output, or undefined when it isn't given that Output at all. */
export function outputHandedOn(wf: Workflow, from: string, to: string, output: string): string | undefined {
  const names = handedOn(wf, from, to);
  if (!names) return output;
  if (names.length === 0) return undefined;
  const value = JSON.parse(output) as Record<string, unknown>;
  return JSON.stringify(Object.fromEntries(Object.entries(value).filter(([k]) => names.includes(k))), null, 2);
}

/** Optional fields an Output must fill in because a Transition it takes hands them on. */
export interface NeededFields {
  /** The deciding value that needs them, as `when` names it; absent when they are always needed. */
  value?: string;
  /** The same in words, as the model writes the value; absent when they are always needed. */
  condition?: string;
  fields: string[];
}

/**
 * The optional fields a Step's Output must fill in, for each deciding value that needs some, or in any case when no
 * field decides. Required fields are left out: they are always filled in.
 */
export function neededFields(wf: Workflow, step: Step): NeededFields[] {
  const optional = step.output.fields.filter((f) => !f.required).map((f) => f.name);
  const neededBy = (transitions: Transition[]) => {
    const handed = new Set(transitions.flatMap((t) => handedOn(wf, step.id, t.to) ?? []));
    return optional.filter((name) => handed.has(name));
  };
  const out = transitionsFrom(wf, step.id);
  const field = decidingField(step);
  if (!field) {
    const fields = step.decidedBy === undefined ? neededBy(out) : [];
    return fields.length > 0 ? [{ fields }] : [];
  }
  return [...new Set(out.flatMap((t) => t.when ?? []))].flatMap((value) => {
    const fields = neededBy(out.filter((t) => t.when?.includes(value)));
    if (fields.length === 0) return [];
    // As the model writes it: a yes/no field holds true or false.
    const written = field.type === "yes-no" ? String(value === "yes") : JSON.stringify(value);
    return [{ value, condition: `${field.name} ${decidesBy(field)} ${written}`, fields }];
  });
}

/** How an Output falls short of what the Transitions it takes hand on. */
export function missingHandedOn(wf: Workflow, step: Step, output: string): string[] {
  const needed = neededFields(wf, step);
  if (needed.length === 0) return [];
  const picked = pickedValues(step, output);
  const value = JSON.parse(output) as Record<string, unknown>;
  const missing = new Map<string, string>();
  for (const n of needed)
    if (n.value === undefined || picked.includes(n.value))
      for (const name of n.fields)
        if (!(name in value) && !missing.has(name))
          missing.set(name, `${name}: missing, and handed on${n.condition ? ` when ${n.condition}` : ""}`);
  return [...missing.values()];
}
