import { useEffect, useRef, useState } from "react";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";
import type { Inventory } from "../../engine/index.js";
import { ActionBar, ActionCircle } from "../action-bar.js";
import { api, errorMessage } from "../api.js";
import { BuilderIllustration, EmptyState } from "../empty-state.js";
import { Dock } from "../dock.js";
import { InventoryScreen } from "../inventory.js";
import { edgeId, WorkflowCanvas } from "./canvas.js";
import { StepPanel, TransitionPanel, WorkflowPanel } from "./panels.js";
import { WorkflowList } from "./workflow-list.js";

const InventoryIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M3 7h18v13H3zM8 7V4h8v3" />
  </svg>
);
const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={d} />
  </svg>
);
const AddStepIcon = icon("M12 5v14M5 12h14");
const SaveIcon = icon("M5 3h11l3 3v15H5zM8 3v6h7V3M8 21v-7h8v7");
const DeleteIcon = icon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13");
const WorkflowsIcon = icon("M4 5h7v6H4zM13 13h7v6h-7zM11 8h3a2 2 0 0 1 2 2v3");
const DetailsIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
);

/** Builder mode: create, open, edit, save and delete Workflows on a canvas. */
export function WorkflowEditor() {
  const [entries, setEntries] = useState<WorkflowEntry[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Workflow | null>(null);
  /** What the file held when the draft was loaded or last saved, to tell edits from hand edits. */
  const baseline = useRef<string>("");
  const [dirty, setDirty] = useState(false);
  const [fileChanged, setFileChanged] = useState(false);
  const [problems, setProblems] = useState<WorkflowProblem[]>([]);
  const [selection, setSelection] = useState<{ step?: string; transition?: string } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [message, setMessage] = useState("");
  /** What the server said when the last create, save or delete was refused. */
  const [failure, setFailure] = useState<string | null>(null);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [band, setBand] = useState<string | null>(null);
  const [newNameRequest, setNewNameRequest] = useState(0);
  const select = (next: { step?: string; transition?: string } | null) => {
    setSelection(next);
    // Selecting a Step or Transition opens Details; clicking empty canvas leaves the dock as it is.
    if (next) setBand("details");
  };

  const validate = (id: string) =>
    api.workflows
      .validate(id)
      .then((v) => setProblems(v?.problems ?? []))
      // Validation is advisory: if it can't run, the editor shows no problems rather than blocking the edit.
      .catch(() => setProblems([]));

  const load = (entry: WorkflowEntry) => {
    baseline.current = JSON.stringify(entry.workflow ?? entry.problems);
    setDraft(entry.workflow ?? null);
    setDirty(false);
    setFileChanged(false);
    setSelection(null);
    setMessage("");
    setFailure(null);
    setConfirmingDelete(false);
    void validate(entry.id);
  };

  useEffect(() => {
    void api.workflows.list().then(setEntries);
    const stopWorkflows = api.workflows.subscribe(setEntries);
    const stopInventory = api.inventory.subscribe(setInventory);
    void api.inventory.get().then(setInventory);
    return () => {
      stopWorkflows();
      stopInventory();
    };
  }, []);

  // A change to the open Workflow's file that did not come from this editor.
  const current = entries.find((w) => w.id === openId);
  const onDisk = JSON.stringify(current?.workflow ?? current?.problems);
  useEffect(() => {
    if (!openId || !current || onDisk === baseline.current) return;
    if (dirty) setFileChanged(true);
    else load(current);
  }, [onDisk]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (entry: WorkflowEntry) => {
    setOpenId(entry.id);
    load(entry);
  };
  const edit = (next: Workflow) => {
    setDraft(next);
    setDirty(true);
    setFailure(null);
  };

  async function create(name: string) {
    try {
      const entry = await api.workflows.create(name);
      setEntries((l) => [...l.filter((w) => w.id !== entry.id), entry].sort((a, b) => a.id.localeCompare(b.id)));
      open(entry);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }
  async function save() {
    if (!openId || !draft) return;
    try {
      const entry = await api.workflows.save(openId, draft);
      baseline.current = JSON.stringify(entry.workflow);
      setDirty(false);
      setFailure(null);
      setMessage(entry.valid ? "Saved." : "Saved, with problems.");
      void validate(openId);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }
  async function remove() {
    if (!openId) return;
    setConfirmingDelete(false);
    try {
      await api.workflows.remove(openId);
      setEntries((l) => l.filter((w) => w.id !== openId));
      setOpenId(null);
      setDraft(null);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }

  // Cmd+S / Ctrl+S saves the open Workflow. The listener always calls the latest save.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function addStep() {
    if (!draft) return;
    let n = draft.steps.length + 1;
    while (draft.steps.some((s) => s.id === `step-${n}`)) n++;
    const model = draft.steps[draft.steps.length - 1]?.model ?? {
      provider: "anthropic" as const,
      name: "claude-sonnet-4-5",
    };
    const step: Workflow["steps"][number] = {
      id: `step-${n}`,
      instruction: "Describe what this Step should do.",
      model,
      mcpTools: [],
      reads: [],
      output: { type: "text" },
      evals: [],
      maxAttempts: 3,
      onExhausted: "fail",
      skills: { required: [], available: [] },
    };
    edit({ ...draft, steps: [...draft.steps, step] });
  }

  const step = draft?.steps.find((s) => s.id === selection?.step);
  const transition = draft?.transitions.find((t) => edgeId(t.from, t.to) === selection?.transition);

  const status = failure ?? (dirty ? "Unsaved changes" : message);
  const openName = draft?.name ?? current?.workflow?.name ?? openId ?? "";

  const details = !draft ? (
    <p>Open a Workflow to see its settings.</p>
  ) : (
    <>
      {problems.length > 0 && (
        <ul aria-label="Validation problems" className="problem-list">
          {problems.map((p) => (
            <li key={p.message}>
              {p.step ? <strong>{p.step}: </strong> : null}
              {p.message}
            </li>
          ))}
        </ul>
      )}
      {step && (
        <StepPanel
          workflow={draft}
          inventory={inventory}
          stepId={step.id}
          onChange={edit}
          onRenamed={(id) => setSelection({ step: id })}
        />
      )}
      {transition && <TransitionPanel workflow={draft} from={transition.from} to={transition.to} onChange={edit} />}
      {!step && !transition && (
        <>
          <p>
            <label>
              Name <input value={draft.name} onChange={(e) => edit({ ...draft, name: e.target.value })} />
            </label>
          </p>
          <WorkflowPanel workflow={draft} inventory={inventory} onChange={edit} />
        </>
      )}
    </>
  );

  return (
    <div className="dock-layout">
      <section aria-label="Workflow editor" className="dock-content">
        <h2>Workflow editor</h2>
        {!openId && (
          <EmptyState
            illustration={<BuilderIllustration />}
            title="No Workflow open"
            action="New Workflow"
            onAction={() => {
              setBand("workflows");
              setNewNameRequest((n) => n + 1);
            }}
          />
        )}
        {openId && !draft && (
          <p role="alert">This file cannot be shown on the canvas: {current?.problems?.join("; ")}</p>
        )}
        {openId && draft && (
          <WorkflowCanvas
            workflow={draft}
            problems={problems}
            selectedStep={selection?.step}
            selectedTransition={selection?.transition}
            onChange={edit}
            onSelect={select}
          />
        )}
        <ActionBar label="Workflow actions">
          {openName && <span className="bar-label">{openName}</span>}
          {draft && <ActionCircle label="Add Step" icon={AddStepIcon} onClick={addStep} />}
          {draft && <ActionCircle label="Save" icon={SaveIcon} onClick={() => void save()} />}
          {openId &&
            (confirmingDelete ? (
              <div
                className="delete-confirm"
                role="group"
                aria-label="Confirm delete"
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  setConfirmingDelete(false);
                }}
              >
                <span>Delete {openName}?</span>
                <button type="button" onClick={() => void remove()}>
                  Delete
                </button>
                <button type="button" autoFocus onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <ActionCircle label="Delete Workflow" icon={DeleteIcon} onClick={() => setConfirmingDelete(true)} />
            ))}
          {status && (
            <span className="status-pill" role="status">
              {status}
            </span>
          )}
          {fileChanged && (
            <span className="status-pill" role="alert">
              The file changed on disk.{" "}
              <button type="button" onClick={() => current && load(current)}>
                Reload from file
              </button>
            </span>
          )}
        </ActionBar>
      </section>
      <Dock
        bands={[
          {
            id: "workflows",
            label: "Workflows",
            icon: WorkflowsIcon,
            panel: (
              <WorkflowList
                entries={entries.map((w) => ({ id: w.id, name: w.workflow?.name ?? w.id, valid: w.valid }))}
                openId={openId}
                onOpen={(id) => {
                  const entry = entries.find((w) => w.id === id);
                  if (entry) open(entry);
                  setBand(null);
                }}
                onCreate={async (name) => {
                  await create(name);
                  setBand(null);
                }}
                focusNewName={newNameRequest}
              />
            ),
          },
          { id: "inventory", label: "Inventory", icon: InventoryIcon, panel: <InventoryScreen /> },
          { id: "details", label: "Details", icon: DetailsIcon, panel: details },
        ]}
        openId={band}
        onChange={setBand}
      />
    </div>
  );
}
