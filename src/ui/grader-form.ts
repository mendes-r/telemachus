/** The Grader form: what a Reference Run's criteria hold as typed, and the Grader they make. */
import type { Grader } from "../engine/index.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS } from "../engine/grader-kinds.js";
import type { JudgeScale } from "../engine/judge-panel.js";

type Kind = Grader["type"];

/** What each kind of Grader's fields hold. A new kind of Grader is a new entry here and in `GRADER_KINDS`. */
export interface GraderForms {
  command: { setup: string; run: string; timeoutSeconds: string };
  "output-field": { field: string; match: "equals" | "pattern"; value: string };
  judge: { rubric: string; scale: JudgeScale };
}

export const GRADER_KINDS: {
  [K in Kind]: {
    label: string;
    /** The fields of a stored Grader of this kind, or empty ones. */
    fields(grader?: Grader & { type: K }): GraderForms[K];
    /** The Grader of the typed fields, or undefined when nothing was typed. */
    grader(fields: GraderForms[K]): (Grader & { type: K }) | undefined;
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
            timeoutSeconds: timeoutSeconds ? Number(timeoutSeconds) : DEFAULT_GRADER_TIMEOUT_SECONDS,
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

export interface GraderForm {
  kind: Kind;
  /** Kept for every kind, so switching back and forth loses nothing. */
  graders: GraderForms;
}

/** The fields of a stored Grader if it is of this kind, or empty ones. */
const fieldsOf = <K extends Kind>(kind: K, grader?: Grader): GraderForms[K] =>
  GRADER_KINDS[kind].fields(grader?.type === kind ? (grader as Grader & { type: K }) : undefined);

/** The form of a stored Grader, or an empty one: a command. */
export function graderForm(grader?: Grader): GraderForm {
  return {
    kind: grader?.type ?? "command",
    graders: {
      command: fieldsOf("command", grader),
      "output-field": fieldsOf("output-field", grader),
      judge: fieldsOf("judge", grader),
    },
  };
}

/** The Grader the form says, or undefined while nothing of its kind is typed. */
export function graderOf({ kind, graders }: GraderForm): Grader | undefined {
  return GRADER_KINDS[kind].grader(graders[kind] as never);
}

/** How a Grader grades, in one line: the first line of what a good result is, the command, or the Output Field. */
export function criteriaSummary(grader: Grader): string {
  switch (grader.type) {
    case "judge":
      return grader.rubric.trim().split("\n")[0] ?? "";
    case "command":
      return grader.run;
    case "output-field":
      return grader.field;
  }
}
