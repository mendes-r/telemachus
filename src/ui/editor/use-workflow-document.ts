import { useEffect, useReducer, useRef, useState } from "react";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";
import { api, errorMessage } from "../api.js";
import { live, useInventory, useWorkflows } from "../use-live-data.js";
import { addStepWithDefault } from "./new-step.js";
import { closedDocument, documentStatus, problemCheck, reduceDocument, type Checked } from "./workflow-document.js";

const byId = (a: WorkflowEntry, b: WorkflowEntry) => a.id.localeCompare(b.id);

/** How long after the Designer's last edit the draft is checked. */
const CHECK_DELAY_MS = 300;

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

  // So does whether its Model Profiles exist and can be used.
  useEffect(() => live.modelProfiles.subscribe(() => setSaves((n) => n + 1)), []);

  // The list changes on disk, hand edits included: the open Workflow may need reloading, or flagging if it has edits.
  useEffect(
    () =>
      live.workflows.subscribe(() => {
        const list = live.workflows.get();
        if (list) dispatch({ type: "listed", entries: list });
      }),
    [],
  );

  // The draft on screen is what is checked, so its problems are those of what the canvas draws. With no draft (a file
  // that isn't a Workflow) the file is. Checked again on every edit, on reload and save, and when the Inventory
  // changes, because a problem that was a missing skill goes away when the skill appears.
  const { id, draft } = state;
  const checkKey = `${id}:${state.baseline}:${saves}:${state.loads}:${state.edits}`;
  // Which Workflow was last checked: a newly opened one is checked at once, an edited one once the Designer pauses.
  const lastChecked = useRef<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let current = true;
    const answer = (problems: WorkflowProblem[], failed = false) => {
      if (!current) return;
      lastChecked.current = id;
      setChecked({ key: checkKey, inventory, problems, failed });
    };
    const ask = () =>
      (draft ? api.workflows.validateDraft(id, draft) : api.workflows.validate(id))
        .then((v) => answer(v?.problems ?? []))
        // Validation is advisory: if it can't run, the editor shows no problems rather than blocking the edit.
        .catch(() => answer([], true));
    // Until the answer comes, the last one stays on screen, so problems don't blink while the Designer types.
    const timer = setTimeout(ask, lastChecked.current === id ? CHECK_DELAY_MS : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id, draft, checkKey, inventory]);
  const problems = id && checked.key.startsWith(`${id}:`) ? checked.problems : [];

  const entry = entries.find((w) => w.id === state.id);

  async function create(name: string, template?: string) {
    try {
      const created = await api.workflows.create(name, template);
      live.workflows.update((list) => [...(list ?? []).filter((w) => w.id !== created.id), created].sort(byId));
      dispatch({ type: "opened", entry: created });
    } catch (e) {
      dispatch({ type: "refused", message: errorMessage(e) });
    }
  }

  /** Saves the draft. Resolves to why the save was refused, if it was; the status says so too. */
  async function save(): Promise<string | undefined> {
    const { id, draft } = state;
    if (!id || !draft) return;
    try {
      const saved = await api.workflows.save(id, draft);
      // Shown at once wherever the list is read, Run mode included, without waiting for the file watcher.
      live.workflows.update((list) => [...(list ?? []).filter((w) => w.id !== saved.id), saved].sort(byId));
      setSaves((n) => n + 1);
      dispatch({ type: "saved", entry: saved, draft });
    } catch (e) {
      const message = errorMessage(e);
      dispatch({ type: "refused", message });
      return message;
    }
  }

  async function remove(benchmark?: "keep" | "delete") {
    const { id } = state;
    if (!id) return;
    try {
      await api.workflows.remove(id, benchmark);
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
    addStep: () => {
      const next = state.draft && addStepWithDefault(state.draft);
      if (next) dispatch({ type: "edited", draft: next });
    },
    /** Takes a Model Profile's new name into the draft. */
    renameModelProfile: (from: string, to: string) => dispatch({ type: "profileRenamed", from, to }),
    create,
    save,
    remove,
  };
}
