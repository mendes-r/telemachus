/**
 * What a Step's Output fields mean: the JSON Schema the model is given, and which Transition a value takes.
 * Pure, and used by the engine and the editor alike.
 */
import type { ItemField, OutputField, Step, Workflow } from "./workflow-schema.js";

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

/** Only a field that is always there and has a known set of values can pick a Transition. */
export const canDecide = (field: OutputField) => field.required && (field.type === "choice" || field.type === "yes-no");

/** The Transitions leaving a Step. It branches when there is more than one. */
export const transitionsFrom = (wf: Workflow, stepId: string) => wf.transitions.filter((t) => t.from === stepId);

/** The names of the Output Fields a Step declares, in order: none for free text, or without a Step. */
export const fieldNames = (step: Step | undefined): string[] => step?.output.fields.map((f) => f.name) ?? [];

/** The field that picks a branching Step's Transition, or undefined when none is set that can. */
export const decidingField = (step: Step): OutputField | undefined =>
  step.output.fields.find((f) => f.name === step.decidedBy && canDecide(f));

/** Every value a deciding field can take. */
export const decidingValues = (field: OutputField): string[] =>
  field.type === "yes-no" ? YES_NO : [...new Set((field.options ?? []).filter((o) => o !== ""))];

/** An Output's deciding value as a Transition's `when` names it, or undefined when it has none. */
export function decidingValue(step: Step, output: string): string | undefined {
  const field = decidingField(step);
  if (!field) return undefined;
  let value: unknown;
  try {
    value = (JSON.parse(output) as Record<string, unknown>)[field.name];
  } catch {
    return undefined;
  }
  return typeof value === "boolean" ? (value ? "yes" : "no") : (value as string);
}

/** The Step a branching Step's Output leads to, or undefined when its deciding value takes no Transition. */
export function routeFor(wf: Workflow, step: Step, output: string): string | undefined {
  const value = decidingValue(step, output);
  if (value === undefined) return undefined;
  return transitionsFrom(wf, step.id).find((t) => t.when?.includes(value))?.to;
}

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

/**
 * For each deciding value of a branching Step, the optional fields its Output must fill in because the Transition taken
 * hands them on. Required fields are left out: they are always filled in.
 */
export function neededFields(wf: Workflow, step: Step): { value: string; condition: string; fields: string[] }[] {
  const field = decidingField(step);
  if (!field) return [];
  const optional = new Set(step.output.fields.filter((f) => !f.required).map((f) => f.name));
  return transitionsFrom(wf, step.id).flatMap((t) => {
    const fields = (handedOn(wf, step.id, t.to) ?? []).filter((name) => optional.has(name));
    if (fields.length === 0) return [];
    return (t.when ?? []).map((value) => {
      // As the model writes it: a yes/no field holds true or false.
      const written = field.type === "yes-no" ? String(value === "yes") : JSON.stringify(value);
      return { value, condition: `${field.name} is ${written}`, fields };
    });
  });
}

/** How an Output falls short of what the Transition its deciding value takes hands on. */
export function missingHandedOn(wf: Workflow, step: Step, output: string): string[] {
  const taken = decidingValue(step, output);
  const needed = neededFields(wf, step).find((n) => n.value === taken);
  if (!needed) return [];
  const value = JSON.parse(output) as Record<string, unknown>;
  return needed.fields
    .filter((name) => !(name in value))
    .map((name) => `${name}: missing, and handed on when ${needed.condition}`);
}
