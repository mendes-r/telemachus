import { useEffect, useRef, useState } from "react";
import type { ValidationResult, WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import type { WorkflowEntry } from "../../engine/workflows.js";
import type { Inventory } from "../../engine/index.js";
import { edgeId, WorkflowCanvas } from "./canvas.js";
import { StepPanel, TransitionPanel, WorkflowPanel } from "./panels.js";

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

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
  const [newName, setNewName] = useState("");
  const [message, setMessage] = useState("");
  const [inventory, setInventory] = useState<Inventory | null>(null);

  const validate = (id: string) =>
    fetch(`/api/workflows/${id}/validation`)
      .then((r) => (r.ok ? (r.json() as Promise<ValidationResult>) : undefined))
      .then((v) => setProblems(v?.problems ?? []));

  const load = (entry: WorkflowEntry) => {
    baseline.current = JSON.stringify(entry.workflow ?? entry.problems);
    setDraft(entry.workflow ?? null);
    setDirty(false);
    setFileChanged(false);
    setSelection(null);
    setMessage("");
    void validate(entry.id);
  };

  useEffect(() => {
    fetch("/api/workflows")
      .then((r) => r.json())
      .then(setEntries);
    const events = new EventSource("/api/workflows/events");
    events.addEventListener("workflows", (e) => setEntries(JSON.parse((e as MessageEvent).data)));
    const inv = new EventSource("/api/inventory/events");
    fetch("/api/inventory")
      .then((r) => r.json())
      .then(setInventory);
    inv.addEventListener("inventory", (e) => setInventory(JSON.parse((e as MessageEvent).data)));
    return () => {
      events.close();
      inv.close();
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
  };

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    const entry = (await (await fetch("/api/workflows", json("POST", { name: newName }))).json()) as WorkflowEntry;
    setNewName("");
    setEntries((l) => [...l.filter((w) => w.id !== entry.id), entry].sort((a, b) => a.id.localeCompare(b.id)));
    open(entry);
  }
  async function save() {
    if (!openId || !draft) return;
    const entry = (await (await fetch(`/api/workflows/${openId}`, json("PUT", draft))).json()) as WorkflowEntry;
    baseline.current = JSON.stringify(entry.workflow);
    setDirty(false);
    setMessage(entry.valid ? "Saved." : "Saved, with problems.");
    void validate(openId);
  }
  async function remove() {
    if (!openId || !window.confirm(`Delete Workflow "${openId}"? Its file is removed.`)) return;
    await fetch(`/api/workflows/${openId}`, json("DELETE"));
    setEntries((l) => l.filter((w) => w.id !== openId));
    setOpenId(null);
    setDraft(null);
  }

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
  const untied = problems.filter((p) => !p.step && !p.transition);

  return (
    <section aria-label="Workflow editor">
      <h2>Workflow editor</h2>
      <form onSubmit={create}>
        <label>
          New Workflow name <input value={newName} onChange={(e) => setNewName(e.target.value)} />
        </label>
        <button type="submit">Create Workflow</button>
      </form>
      {entries.length === 0 && <p>No Workflows yet. Create one above.</p>}
      <ul>
        {entries.map((w) => (
          <li key={w.id}>
            <button aria-current={w.id === openId} onClick={() => open(w)}>
              {w.workflow?.name ?? w.id}
            </button>
            {!w.valid && <small> (has problems)</small>}
          </li>
        ))}
      </ul>
      {openId && !draft && (
        <div>
          <p role="alert">This file cannot be shown on the canvas: {current?.problems?.join("; ")}</p>
          <button onClick={remove}>Delete Workflow</button>
        </div>
      )}
      {openId && draft && (
        <div>
          <p>
            <label>
              Name <input value={draft.name} onChange={(e) => edit({ ...draft, name: e.target.value })} />
            </label>{" "}
            <button onClick={addStep}>Add Step</button> <button onClick={save}>Save</button>{" "}
            <button onClick={remove}>Delete Workflow</button> {dirty ? "Unsaved changes" : message}
          </p>
          {fileChanged && (
            <p role="alert">
              The file changed on disk. <button onClick={() => current && load(current)}>Reload from file</button>
            </p>
          )}
          <WorkflowCanvas
            workflow={draft}
            problems={problems}
            selectedStep={selection?.step}
            selectedTransition={selection?.transition}
            onChange={edit}
            onSelect={setSelection}
          />
          {step && (
            <StepPanel
              workflow={draft}
              inventory={inventory}
              stepId={step.id}
              onChange={edit}
              onRenamed={(id) => setSelection({ step: id })}
            />
          )}
          {transition && (
            <TransitionPanel
              workflow={draft}
              inventory={inventory}
              from={transition.from}
              to={transition.to}
              onChange={edit}
            />
          )}
          {!step && !transition && <WorkflowPanel workflow={draft} inventory={inventory} onChange={edit} />}
          {untied.length > 0 && (
            <ul aria-label="Validation problems">
              {untied.map((p) => (
                <li key={p.message}>{p.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
