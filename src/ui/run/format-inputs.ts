import type { RunRecord } from "../../engine/index.js";

/** A Run's Inputs on one line. */
export const inputsLine = (inputs: RunRecord["inputs"]) =>
  Object.entries(inputs)
    .map(([name, value]) => `${name}: ${value}`)
    .join(", ");
