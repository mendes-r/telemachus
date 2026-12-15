/** The Benchmark Case form: what it holds as typed, and the Case it makes of that. */
import type { BenchmarkCaseDoc, Grader } from "../engine/index.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS, TRIABLE_ON_A_COMMIT } from "../engine/grader-kinds.js";
import type { JudgeScale } from "../engine/judge-panel.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { typedInputs, type TypedValues } from "./run-inputs.js";

type GraderDoc = NonNullable<BenchmarkCaseDoc["grader"]>;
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

/** What a Case starts from: a commit of the Workspace, or its own Starting Files. */
export type StartKind = "commit" | "files";

export interface CaseForm {
  start: StartKind;
  commit: string;
  /** The Starting Files the Case has, and what saving it is to write and remove. */
  files: { stored: string[]; written: Record<string, string>; removed: string[] };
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
export function caseForm(stored: Partial<BenchmarkCaseDoc> & { startingFiles?: string[] } = {}): CaseForm {
  const { commit = "", inputs = {}, grader, reference, startingFiles = [] } = stored;
  const form: CaseForm = {
    start: "commit",
    files: { stored: startingFiles, written: {}, removed: [] },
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
  // One that declares both keeps its files: the other choice would delete them.
  return startingFiles.length > 0 ? withStart(form, "files") : form;
}

/** The form with another start. A Case with Starting Files takes its reference as a patch only. */
export function withStart(form: CaseForm, start: StartKind): CaseForm {
  const { reference } = form;
  return start === "files" && reference.kind === "commit"
    ? { ...form, start, reference: { ...reference, kind: "patch" } }
    : { ...form, start };
}

/** The Starting Files the Case has once saved, each with how saving changes it. */
export function startingFilesOf({ files: { stored, written, removed } }: CaseForm) {
  const kept = stored.filter((path) => !removed.includes(path));
  return [...new Set([...kept, ...Object.keys(written)])].sort().map((path) => ({
    path,
    ...(path in written ? { change: stored.includes(path) ? ("replaced" as const) : ("added" as const) } : {}),
  }));
}

/** Adds a Starting File, or replaces the one at `path`. The content is base64. */
export function putStartingFile(form: CaseForm, path: string, content: string): CaseForm {
  const { files } = form;
  return {
    ...form,
    files: {
      ...files,
      written: { ...files.written, [path]: content },
      removed: files.removed.filter((p) => p !== path),
    },
  };
}

export function removeStartingFile(form: CaseForm, path: string): CaseForm {
  const { stored, written, removed } = form.files;
  return {
    ...form,
    files: {
      stored,
      written: Object.fromEntries(Object.entries(written).filter(([p]) => p !== path)),
      removed: stored.includes(path) ? [...new Set([...removed, path])] : removed,
    },
  };
}

/** A file's bytes as they are sent. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In pieces: a function call takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** What saving is to do to the Starting Files: a Case that starts from a commit keeps none. */
function startingFileChanges({ start, files: { stored, written, removed } }: CaseForm) {
  const write = start === "files" ? Object.entries(written).map(([path, content]) => ({ path, content })) : [];
  const remove = start === "files" ? removed : stored;
  return write.length > 0 || remove.length > 0 ? { write, remove } : undefined;
}

/** The Case the form says, for the Run Inputs its Benchmark declares. */
export function caseDoc(declared: RunInputDecl[], form: CaseForm) {
  const { start, commit, values, kind, graders, reference } = form;
  const grader = graderOf(kind, graders);
  const changes = startingFileChanges(form);
  const doc: BenchmarkCaseDoc = {
    ...(start === "commit" ? { commit: commit.trim() } : {}),
    ...(changes ? { startingFileChanges: changes } : {}),
    inputs: typedInputs(declared, values),
    ...(grader ? { grader } : {}),
    ...(usesReference(kind) && reference.kind === "commit" ? { reference: { commit: reference.commit.trim() } } : {}),
    ...(usesReference(kind) && reference.kind === "patch" ? { reference: { patch: reference.patch } } : {}),
  };
  return doc;
}
