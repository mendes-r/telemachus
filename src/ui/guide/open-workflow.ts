import type { OpenWorkflow } from "../../engine/index.js";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";

/** The parts of the editor's document the Guide is told about. */
export interface EditorDocument {
  id: string | null;
  draft: Workflow | null;
  /** The draft has edits that are not saved. */
  dirty: boolean;
  problems: WorkflowProblem[];
  /** The open Workflow's file as it is on disk. */
  entry: WorkflowEntry | undefined;
}

/** What is open in the editor, with the same problems the editor lists. */
export function openWorkflow({ id, draft, dirty, problems, entry }: EditorDocument): OpenWorkflow {
  if (id === null) return { state: "none" };
  if (!draft) return { state: "invalid-file", id, problems: entry?.problems ?? [] };
  return { state: "open", id, draft, unsaved: dirty, problems };
}
