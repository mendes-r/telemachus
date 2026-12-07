import type { OpenWorkflow } from "../../engine/index.js";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";
import type { ProblemCheck } from "../editor/workflow-document.js";

/** The parts of the editor's document the Guide is told about. */
export interface EditorDocument {
  id: string | null;
  draft: Workflow | null;
  /** The draft has edits that are not saved. */
  dirty: boolean;
  problems: WorkflowProblem[];
  /** Whether `problems` are those of the file as it is now. */
  check: ProblemCheck;
  /** The open Workflow's file as it is on disk. */
  entry: WorkflowEntry | undefined;
}

/** What is open in the editor, with the same problems the editor lists. */
export function openWorkflow({ id, draft, dirty, check, problems, entry }: EditorDocument): OpenWorkflow {
  if (id === null) return { state: "none" };
  // Only of a file that isn't a Workflow: the listed problems of one that is can quote what the model must not see.
  if (!draft) return { state: "invalid-file", id, problems: (!entry?.workflow && entry?.problems) || [] };
  return { state: "open", id, draft, unsaved: dirty, check, problems };
}
