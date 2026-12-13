import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";
import { renameModelProfile } from "./form-state.js";

/**
 * The editing session of one Workflow in Builder mode: the draft the Designer is changing, and what the file held when
 * the draft was loaded or last saved. Everything here is pure, so the lifecycle is tested without a browser.
 */
export interface DocumentState {
  /** The open Workflow's id, or null when none is open. */
  id: string | null;
  /** What the Designer is editing. Null when none is open, or when the file can't be read as a Workflow. */
  draft: Workflow | null;
  /** The file's state when the draft was loaded or last saved, to tell the Designer's own saves from hand edits. */
  baseline: string;
  /** The draft differs from what was loaded or saved. */
  dirty: boolean;
  /** The file changed on disk while the draft had unsaved edits. */
  fileChanged: boolean;
  message: string;
  /** What the server said when the last create, save or delete was refused. */
  failure: string | null;
  /** How many times the draft has been replaced by the file's content. Anything tied to the old draft is stale. */
  loads: number;
  /** How many edits the draft has had, so what was worked out from an earlier draft is known to be out of date. */
  edits: number;
}

export const closedDocument: DocumentState = {
  id: null,
  draft: null,
  baseline: "",
  dirty: false,
  fileChanged: false,
  message: "",
  failure: null,
  loads: 0,
  edits: 0,
};

/**
 * What a Workflow file holds, as far as the editor can tell: the Workflow, or why the file isn't one. The same
 * measure for every comparison, so a file that fails the schema reads the same whether it was loaded or just saved.
 */
export const fingerprint = (entry: WorkflowEntry) => JSON.stringify(entry.workflow ?? entry.problems);

export type DocumentEvent =
  /** The Designer opened a Workflow, or reloaded it from its file. */
  | { type: "opened"; entry: WorkflowEntry }
  | { type: "edited"; draft: Workflow }
  /** A save went through: `entry` is the file as saved, `draft` is what was sent. */
  | { type: "saved"; entry: WorkflowEntry; draft: Workflow }
  | { type: "refused"; message: string }
  /** A Model Profile is being renamed, which also rewrites the files of the Workflows that name it. */
  | { type: "profileRenamed"; from: string; to: string }
  /** The Workflow list changed on disk, hand edits included. */
  | { type: "listed"; entries: WorkflowEntry[] }
  | { type: "deleted" };

const load = (state: DocumentState, entry: WorkflowEntry): DocumentState => ({
  id: entry.id,
  draft: entry.workflow ?? null,
  baseline: fingerprint(entry),
  dirty: false,
  fileChanged: false,
  message: "",
  failure: null,
  loads: state.loads + 1,
  edits: state.edits,
});

export function reduceDocument(state: DocumentState, event: DocumentEvent): DocumentState {
  switch (event.type) {
    case "opened":
      return load(state, event.entry);
    case "edited":
      return state.id === null
        ? state
        : { ...state, draft: event.draft, dirty: true, failure: null, edits: state.edits + 1 };
    case "saved":
      if (state.id !== event.entry.id) return state;
      return {
        ...state,
        baseline: fingerprint(event.entry),
        // Edits made while the save was in flight are not in the file.
        dirty: state.draft !== event.draft,
        // The save has overwritten whatever changed on disk.
        fileChanged: false,
        failure: null,
        message: "Saved.",
      };
    case "refused":
      return { ...state, failure: event.message };
    case "profileRenamed": {
      const renamed = (wf: Workflow) => renameModelProfile(wf, event.from, event.to);
      // The file is rewritten the same way, so that is not a change made elsewhere. A baseline that holds the
      // problems of a file that is no Workflow is left as it is.
      const file: unknown = state.baseline ? JSON.parse(state.baseline) : null;
      const baseline = file && !Array.isArray(file) ? JSON.stringify(renamed(file as Workflow)) : state.baseline;
      const draft = state.draft && renamed(state.draft);
      return { ...state, baseline, draft, edits: draft === state.draft ? state.edits : state.edits + 1 };
    }
    case "listed": {
      const entry = event.entries.find((w) => w.id === state.id);
      if (!entry) return state;
      // The file holds what the draft was loaded from: a change seen before this one has been undone.
      if (fingerprint(entry) === state.baseline) return state.fileChanged ? { ...state, fileChanged: false } : state;
      return state.dirty ? { ...state, fileChanged: true } : load(state, entry);
    }
    case "deleted":
      return { ...closedDocument, loads: state.loads + 1, edits: state.edits };
  }
}

/** The last answer validation gave, and what it was asked about. */
export interface Checked {
  /** Names the Workflow and the draft (or, with no draft, the content of its file) that were checked. */
  key: string;
  /** The Inventory it was checked against. */
  inventory: unknown;
  problems: WorkflowProblem[];
  failed: boolean;
}

/** Whether the open Workflow's problems are known: not yet checked, checked, or couldn't be checked. */
export type ProblemCheck = "pending" | "done" | "failed";

export function problemCheck(checked: Checked, key: string, inventory: unknown): ProblemCheck {
  if (checked.key !== key || checked.inventory !== inventory) return "pending";
  return checked.failed ? "failed" : "done";
}

/**
 * Why Run mode can't be opened for the open Workflow, or null when it can. A Run starts from the saved file, so both
 * the draft and the file must be free of problems.
 */
export function runBlocker(open: {
  id: string | null;
  draft: Workflow | null;
  /** The draft's problems, as validation last reported them: the draft on screen, not the saved file. */
  problems: readonly unknown[];
  /** Whether the saved file is a valid Workflow; undefined until the file is listed. */
  savedValid: boolean | undefined;
}): string | null {
  if (!open.id) return "Open a Workflow first";
  if (!open.draft || open.problems.length > 0 || open.savedValid === false)
    return "Fix this Workflow's problems and save it first";
  return null;
}

/** The status the action bar shows. */
export const documentStatus = (state: DocumentState) =>
  state.failure ?? (state.dirty ? "Unsaved changes" : state.message);
