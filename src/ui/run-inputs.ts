import type { RunInputValue } from "../engine/index.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";

/** What the fields for Run Inputs hold: text as typed, or whether a box is ticked. */
export type TypedValues = Record<string, string | boolean>;

/** The Run Inputs those fields give, each as its declared type. An empty field gives none. */
export function typedInputs(declared: RunInputDecl[], values: TypedValues): Record<string, RunInputValue> {
  const inputs: Record<string, RunInputValue> = {};
  for (const d of declared) {
    const v = values[d.name];
    if (d.type === "boolean") inputs[d.name] = v === true;
    else if (v !== undefined && v !== "") inputs[d.name] = d.type === "number" ? Number(v) : v;
  }
  return inputs;
}
