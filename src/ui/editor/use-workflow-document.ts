import { useEffect, useReducer, useState } from "react";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";
import { api, errorMessage } from "../api.js";
import { live, useInventory, useWorkflows } from "../use-live-data.js";
import { addStep } from "./form-state.js";
import { closedDocument, documentStatus, problemCheck, reduceDocument, type Checked } from "./workflow-document.js";

const byId = (a: WorkflowEntry, b: WorkflowEntry) => a.id.localeCompare(b.id);

/**
 * Builder mode's Workflow list and the one Workflow open for editing: the draft, whether it is saved, and what the
 * file on disk is doing. The rules for that live in `reduceDocument`; this wires them to the server.
 */
export function useWorkflowDocument() {
  const entries = useWorkflows();
  const [state, dispatch] = useReducer(reduceDocument, closedDocument);
  // Problems belong to the Workflow and check they were made for: another Workflow's are never shown while they load.
  const [checked, setChecked] = useState<Checked>({ key: "", inventory: undefined, problems: [], failed: false });
  // Counts saves, so the file is checked again after every one, even a save that left the file as it was.
  const [saves, setSaves] = useState(0);
  // A Workflow's problems also depend on the Inventory (a skill that is gone, a tool that is not available).
  const inventory = useInventory();

  // The list changes on disk, hand edits included: the open Workflow may need reloading, or flagging if it has edits.
  useEffect(
    () =>
      live.workflows.subscribe(() => {
        const list = live.workflows.get();
        if (list) dispatch({ type: "listed", entries: list });
      }),
    [],
  );

  // Checked again whenever what the file holds changes (on open, on reload and on save) and when the Inventory
  // changes, because a problem that was a missing skill goes away when the skill appears.
  const checkKey = `${state.id}:${state.baseline}:${saves}`;
  useEffect(() => {
    if (!state.id) return;
    let current = true;
    const answer = (problems: WorkflowProblem[], failed = false) => {
      if (current) setChecked({ key: checkKey, inventory, problems, failed });
    };
    api.workflows
      .validate(state.id)
      .then((v) => answer(v?.problems ?? []))
      // Validation is advisory: if it can't run, the editor shows no problems rather than blocking the edit.
      .catch(() => answer([], true));
    return () => {
      current = false;
    };
  }, [state.id, checkKey, inventory]);
  const problems = state.id && checked.key.startsWith(`${state.id}:`) ? checked.problems : [];

  const entry = entries.find((w) => w.id === state.id);

  async function create(name: string) {
    try {
      const created = await api.workflows.create(name);
      live.workflows.update((list) => [...(list ?? []).filter((w) => w.id !== created.id), created].sort(byId));
      dispatch({ type: "opened", entry: created });
    } catch (e) {
      dispatch({ type: "refused", message: errorMessage(e) });
    }
  }

  async function save() {
    const { id, draft } = state;
    if (!id || !draft) return;
    try {
      const saved = await api.workflows.save(id, draft);
      // Shown at once wherever the list is read, Run mode included, without waiting for the file watcher.
      live.workflows.update((list) => [...(list ?? []).filter((w) => w.id !== saved.id), saved].sort(byId));
      setSaves((n) => n + 1);
      dispatch({ type: "saved", entry: saved, draft });
    } catch (e) {
      dispatch({ type: "refused", message: errorMessage(e) });
    }
  }

  async function remove() {
    const { id } = state;
    if (!id) return;
    try {
      await api.workflows.remove(id);
      live.workflows.update((list) => (list ?? []).filter((w) => w.id !== id));
      dispatch({ type: "deleted" });
    } catch (e) {
      dispatch({ type: "refused", message: errorMessage(e) });
    }
  }

  return {
    entries,
    /** The open Workflow's entry as the file holds it now. It has no Workflow when the file can't be read as one. */
    entry,
    id: state.id,
    draft: state.draft,
    /** The draft has edits that are not saved. */
    dirty: state.dirty,
    /** The file changed on disk while the draft has unsaved edits. */
    fileChanged: state.fileChanged,
    /** Anything tied to the draft is stale once this changes: the draft was replaced by the file's content. */
    loads: state.loads,
    status: documentStatus(state),
    problems,
    /** `problems` are only to be relied on as complete and current when this is "done". */
    check: problemCheck(checked, checkKey, inventory),
    open: (id: string) => {
      const found = entries.find((w) => w.id === id);
      if (found) dispatch({ type: "opened", entry: found });
    },
    reload: () => entry && dispatch({ type: "opened", entry }),
    edit: (draft: Workflow) => dispatch({ type: "edited", draft }),
    addStep: () => state.draft && dispatch({ type: "edited", draft: addStep(state.draft) }),
    create,
    save,
    remove,
  };
}
