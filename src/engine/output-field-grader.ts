/** The Output Field Grader: a field of the Output of the Step a Trial ended on, compared with what was expected. */
import type { OutputFieldGrader } from "./benchmarks.js";
import type { GraderResult } from "./grader.js";
import type { RunEvent } from "./runs.js";
import type { FieldType } from "./workflow-schema.js";

type Expected = NonNullable<OutputFieldGrader["equals"]>;

/**
 * `expected` as a value of a field of this type, or undefined when no such field could hold it. A form gives text, so a
 * number may be written as one, and a yes/no as "yes", "no", "true" or "false".
 */
export function expectedValue(type: Exclude<FieldType, "choices" | "list">, expected: Expected): Expected | undefined {
  if (type === "number") {
    const value = typeof expected === "string" && expected.trim() === "" ? NaN : Number(expected);
    return typeof expected !== "boolean" && Number.isFinite(value) ? value : undefined;
  }
  if (type === "yes-no") {
    const word = String(expected).toLowerCase();
    return word === "yes" || word === "true" ? true : word === "no" || word === "false" ? false : undefined;
  }
  return String(expected);
}

/** Exact match by the kind of value the Output holds, or the pattern, for text. */
function matches({ equals, pattern }: OutputFieldGrader, value: unknown): boolean {
  if (pattern !== undefined) return typeof value === "string" && new RegExp(pattern).test(value);
  const type = typeof value === "boolean" ? "yes-no" : typeof value === "number" ? "number" : "text";
  // A list, an object or nothing equals no expected value.
  return value === expectedValue(type, equals!);
}

export function gradeByOutputField(grader: OutputFieldGrader, events: RunEvent[]): GraderResult {
  const { field, equals, pattern } = grader;
  // The last Output accepted: a branch or a loop leaves earlier ones behind.
  const ended = events.findLast((e) => e.type === "step-output");
  let value: unknown;
  try {
    value = (JSON.parse(ended!.output) as Record<string, unknown>)[field];
  } catch {
    value = undefined;
  }
  const wanted = pattern === undefined ? JSON.stringify(equals) : `a match of /${pattern}/`;
  const found = value === undefined ? `no "${field}" in its Output` : `${field} = ${JSON.stringify(value)}`;
  return {
    grade: matches(grader, value) ? 1 : 0,
    output: `Step "${ended?.step}" ended the Trial with ${found}. Expected ${wanted}.`,
  };
}
