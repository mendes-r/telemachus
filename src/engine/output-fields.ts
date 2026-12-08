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

/** The field that picks a branching Step's Transition, or undefined when none is set that can. */
export const decidingField = (step: Step): OutputField | undefined =>
  step.output.fields.find((f) => f.name === step.decidedBy && canDecide(f));

/** Every value a deciding field can take. */
export const decidingValues = (field: OutputField): string[] =>
  field.type === "yes-no" ? YES_NO : [...new Set((field.options ?? []).filter((o) => o !== ""))];

/** The Step a branching Step's Output leads to, or undefined when its deciding value takes no Transition. */
export function routeFor(wf: Workflow, step: Step, output: string): string | undefined {
  const field = decidingField(step);
  if (!field) return undefined;
  let value: unknown;
  try {
    value = (JSON.parse(output) as Record<string, unknown>)[field.name];
  } catch {
    return undefined;
  }
  const named = typeof value === "boolean" ? (value ? "yes" : "no") : value;
  return transitionsFrom(wf, step.id).find((t) => t.when?.includes(named as string))?.to;
}
