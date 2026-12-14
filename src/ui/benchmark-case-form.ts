/** The Benchmark Case form: what it holds as typed, and the Case it makes of that. */
import type { BenchmarkCaseDoc, Grader } from "../engine/index.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS, TRIABLE_ON_A_COMMIT } from "../engine/grader-kinds.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { typedInputs, type TypedValues } from "./run-inputs.js";

type GraderDoc = NonNullable<BenchmarkCaseDoc["grader"]>;
type Kind = Grader["type"];

/** What each kind of Grader's fields hold. A new kind of Grader is a new entry here and in `GRADER_KINDS`. */
export interface GraderForms {
  command: { setup: string; run: string; timeoutSeconds: string };
  "output-field": { field: string; match: "equals" | "pattern"; value: string };
  judge: { rubric: string; scale: "pass-fail" | "score" };
}

export const GRADER_KINDS: {
  [K in Kind]: {
    label: string;
    /** The fields of a stored Grader of this kind, or empty ones. */
    fields(grader?: GraderDoc & { type: K }): GraderForms[K];
    /** The Grader of the typed fields, or undefined when nothing was typed. */
    grader(fields: GraderForms[K]): (GraderDoc & { type: K }) | undefined;
  };
} = {
  command: {
    label: "Command",
    fields: (g) => ({
      setup: g?.setup ?? "",
      run: g?.run ?? "",
      timeoutSeconds:
        g?.timeoutSeconds === undefined || g.timeoutSeconds === DEFAULT_GRADER_TIMEOUT_SECONDS
          ? ""
          : `${g.timeoutSeconds}`,
    }),
    grader: ({ setup, run, timeoutSeconds }) =>
      setup || run || timeoutSeconds
        ? {
            type: "command",
            ...(setup ? { setup } : {}),
            run,
            ...(timeoutSeconds ? { timeoutSeconds: Number(timeoutSeconds) } : {}),
          }
        : undefined,
  },
  "output-field": {
    label: "Output Field",
    fields: (g) => ({
      field: g?.field ?? "",
      match: g?.pattern === undefined ? "equals" : "pattern",
      value: String(g?.pattern ?? g?.equals ?? ""),
    }),
    // The engine takes a number or yes/no written as text.
    grader: ({ field, match, value }) =>
      field || value
        ? { type: "output-field", field, ...(match === "pattern" ? { pattern: value } : { equals: value }) }
        : undefined,
  },
  // The judge itself is the Benchmark's, not the Case's.
  judge: {
    label: "Judge",
    fields: (g) => ({ rubric: g?.rubric ?? "", scale: g?.scale ?? "pass-fail" }),
    grader: ({ rubric, scale }) => (rubric || scale !== "pass-fail" ? { type: "judge", rubric, scale } : undefined),
  },
};

/** Whether a Case of this kind of Grader can have a reference. */
export const usesReference = (kind: Kind) => TRIABLE_ON_A_COMMIT[kind];

export type ReferenceKind = "none" | "commit" | "patch";

export interface CaseForm {
  commit: string;
  values: TypedValues;
  kind: Kind;
  /** Kept for every kind, so switching back and forth loses nothing. */
  graders: GraderForms;
  reference: { kind: ReferenceKind; commit: string; patch: string };
}

/** The fields of a stored Grader if it is of this kind, or empty ones. */
const fieldsOf = <K extends Kind>(kind: K, grader?: GraderDoc): GraderForms[K] =>
  GRADER_KINDS[kind].fields(grader?.type === kind ? (grader as GraderDoc & { type: K }) : undefined);

const graderOf = <K extends Kind>(kind: K, graders: GraderForms) => GRADER_KINDS[kind].grader(graders[kind]);

/** The form of a stored Case, or of a new one. */
export function caseForm(stored: Partial<BenchmarkCaseDoc> = {}): CaseForm {
  const { commit = "", inputs = {}, grader, reference } = stored;
  return {
    commit,
    values: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, typeof v === "boolean" ? v : String(v)])),
    kind: grader?.type ?? "command",
    graders: {
      command: fieldsOf("command", grader),
      "output-field": fieldsOf("output-field", grader),
      judge: fieldsOf("judge", grader),
    },
    reference: {
      kind: !reference ? "none" : "commit" in reference ? "commit" : "patch",
      commit: reference && "commit" in reference ? reference.commit : "",
      patch: reference && "patch" in reference ? reference.patch : "",
    },
  };
}

/** The Case the form says, for the Run Inputs its Benchmark declares. */
export function caseDoc(declared: RunInputDecl[], { commit, values, kind, graders, reference }: CaseForm) {
  const grader = graderOf(kind, graders);
  const doc: BenchmarkCaseDoc = {
    commit: commit.trim(),
    inputs: typedInputs(declared, values),
    ...(grader ? { grader } : {}),
    ...(usesReference(kind) && reference.kind === "commit" ? { reference: { commit: reference.commit.trim() } } : {}),
    ...(usesReference(kind) && reference.kind === "patch" ? { reference: { patch: reference.patch } } : {}),
  };
  return doc;
}
