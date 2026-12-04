import { useEffect, useRef, useState } from "react";
import { ActionBar, ActionCircle } from "../action-bar.js";
import { BuilderIllustration, EmptyState } from "../empty-state.js";
import { Dock } from "../dock.js";
import { useInventory } from "../use-live-data.js";
import { edgeId, WorkflowCanvas } from "./canvas.js";
import { draftProblems, sectionsWithProblems } from "./form-state.js";
import { StepPanel, TransitionPanel, WorkflowPanel } from "./panels.js";
import type { useWorkflowDocument } from "./use-workflow-document.js";
import { WorkflowSwitcher, type SwitcherState } from "./workflow-switcher.js";
import { WorkspacePanel } from "./workspace-panel.js";

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={d} />
  </svg>
);
const SaveIcon = icon("M5 3h11l3 3v15H5zM8 3v6h7V3M8 21v-7h8v7");
const DeleteIcon = icon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13");
const DetailsIcon = icon("M4 6h16M4 12h16M4 18h10");

type Selection = { step?: string; transition?: string };

/** Builder mode: create, open, edit, save and delete Workflows on a canvas. */
export function WorkflowEditor({ doc }: { doc: ReturnType<typeof useWorkflowDocument> }) {
  const { draft } = doc;
  const inventory = useInventory() ?? null;
  // The panel is a Dock of one band: collapsed, it is a thin edge.
  const [panel, setPanel] = useState<"details" | null>(null);
  const [switcher, setSwitcher] = useState<SwitcherState>("closed");

  // Selection and the delete confirmation belong to one draft: when the draft is replaced by the file's content,
  // or the Workflow is deleted, they start again.
  const [view, setView] = useState<{ loads: number; selection: Selection | null; confirmingDelete: boolean }>({
    loads: 0,
    selection: null,
    confirmingDelete: false,
  });
  const fresh: typeof view =
    view.loads === doc.loads ? view : { loads: doc.loads, selection: null, confirmingDelete: false };
  const { selection, confirmingDelete } = fresh;
  const setSelection = (next: Selection | null) => setView({ loads: doc.loads, selection: next, confirmingDelete });
  const setConfirmingDelete = (next: boolean) => setView({ loads: doc.loads, selection, confirmingDelete: next });
  const select = (next: Selection | null) => {
    setSelection(next);
    // Selecting a Step or Transition opens the panel; clicking empty canvas leaves it as it is.
    if (next) setPanel("details");
  };

  // Cmd+S / Ctrl+S saves the open Workflow. The listener always calls the latest save.
  const saveRef = useRef(doc.save);
  useEffect(() => {
    saveRef.current = doc.save;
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

  const step = draft?.steps.find((s) => s.id === selection?.step);
  const transition = draft?.transitions.find((t) => edgeId(t.from, t.to) === selection?.transition);

  const openId = doc.id;
  const openName = draft?.name ?? doc.entry?.workflow?.name ?? openId ?? "";
  const fileProblems = doc.entry?.problems ?? [];
  const problems = draft ? draftProblems(draft, doc.problems) : [];

  const details = !draft ? (
    openId ? (
      <>
        <p>This file is not a valid Workflow, so it can't be edited here. It reloads when you fix it in your editor.</p>
        <ul aria-label="File problems" className="problem-list">
          {fileProblems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </>
    ) : (
      <p>No Workflow open</p>
    )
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
          problemSections={sectionsWithProblems(problems, step.id)}
          onChange={doc.edit}
          onRenamed={(id) => setSelection({ step: id })}
        />
      )}
      {transition && <TransitionPanel workflow={draft} from={transition.from} to={transition.to} onChange={doc.edit} />}
      {!step && !transition && (
        <>
          <p>
            <label>
              Name <input value={draft.name} onChange={(e) => doc.edit({ ...draft, name: e.target.value })} />
            </label>
          </p>
          <WorkflowPanel workflow={draft} inventory={inventory} onChange={doc.edit} />
          <p>
            <button type="button" onClick={doc.addStep}>
              Add Step
            </button>
          </p>
          <WorkspacePanel inventory={inventory} />
        </>
      )}
    </>
  );

  return (
    <div className="dock-layout builder">
      <section aria-label="Workflow editor" className="dock-content">
        <h2>Workflow editor</h2>
        {!openId && (
          <EmptyState
            illustration={<BuilderIllustration />}
            title="No Workflow open"
            action="New Workflow"
            onAction={() => setSwitcher("new")}
          />
        )}
        {openId && !draft && <p role="alert">This file cannot be shown on the canvas: {fileProblems.join("; ")}</p>}
        {openId && draft && (
          <WorkflowCanvas
            key={openId}
            workflow={draft}
            problems={problems}
            selectedStep={selection?.step}
            selectedTransition={selection?.transition}
            onChange={doc.edit}
            onSelect={select}
          />
        )}
        <ActionBar
          label="Workflow actions"
          title={openName}
          beside={
            <WorkflowSwitcher
              state={switcher}
              onState={setSwitcher}
              entries={doc.entries.map((w) => ({ id: w.id, name: w.workflow?.name ?? w.id, valid: w.valid }))}
              openId={openId}
              onOpen={(id) => {
                doc.open(id);
                // A file that isn't a Workflow has nothing to select: show what is wrong with it.
                if (!doc.entries.find((w) => w.id === id)?.workflow) setPanel("details");
              }}
              onCreate={doc.create}
            />
          }
        >
          {draft && <ActionCircle label="Save" icon={SaveIcon} onClick={() => void doc.save()} />}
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
                <button type="button" onClick={() => void doc.remove()}>
                  Delete
                </button>
                <button type="button" autoFocus onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <ActionCircle label="Delete Workflow" icon={DeleteIcon} onClick={() => setConfirmingDelete(true)} />
            ))}
          {doc.status && (
            <span className="status-pill" role="status">
              {doc.status}
            </span>
          )}
          {doc.fileChanged && (
            <span className="status-pill" role="alert">
              The file changed on disk.{" "}
              <button type="button" onClick={doc.reload}>
                Reload from file
              </button>
            </span>
          )}
        </ActionBar>
      </section>
      <Dock
        bands={[{ id: "details", label: "Details", icon: DetailsIcon, panel: details }]}
        openId={panel}
        onChange={setPanel}
      />
    </div>
  );
}
