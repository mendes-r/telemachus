import { useEffect, useRef, useState } from "react";
import type { SkillResource } from "../../engine/index.js";
import { ActionBar, ActionCircle } from "../action-bar.js";
import { Dock } from "../dock.js";
import { GuidePanel } from "../guide/guide-panel.js";
import type { useGuide } from "../guide/use-guide.js";
import { InventoryScreen } from "../inventory.js";
import { showInBenchmarkMode } from "../benchmark-view.js";
import { MeasureSheet } from "../measure-sheet.js";
import { ProblemsPopup } from "../problems-popup.js";
import { unsavedProfiles } from "../model-profile-options.js";
import { openSettings } from "../settings/open-settings.js";
import { useInventory, useLoadedWorkflows, useModelProfiles, useWorkflowTemplates } from "../use-live-data.js";
import { WorkflowCanvas } from "./canvas.js";
import { edgeId } from "./geometry.js";
import { GraphPreview } from "./graph-preview.js";
import { MeasurementNote } from "./measurement-note.js";
import { BoundPanel, StepsPanel } from "./bound-panels.js";
import { StepPanel, TransitionPanel, WorkflowPanel } from "./panels.js";
import { SkillPanel } from "./skill-panel.js";
import { useSkillDocument } from "./use-skill-document.js";
import type { useWorkflowDocument } from "./use-workflow-document.js";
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
const SaveIcon = icon("M5 3h11l3 3v15H5zM8 3v6h7V3M8 21v-7h8v7");
const DeleteIcon = icon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13");
const MeasureIcon = icon("M4 20h16M7 16v-5M12 16V6M17 16v-8");
const WorkflowsIcon = icon("M4 5h7v6H4zM13 13h7v6h-7zM11 8h3a2 2 0 0 1 2 2v3");
const DetailsIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
);

type Selection = { step?: string; steps?: string[]; bound?: string; transition?: string; skill?: string };

/** Builder mode: create, open, edit, save and delete Workflows on a canvas. */
export function WorkflowEditor({
  doc,
  guide,
  setupHash,
}: {
  doc: ReturnType<typeof useWorkflowDocument>;
  guide: ReturnType<typeof useGuide>;
  /** The hash of the open Workflow's Setup as its files are now, once known. */
  setupHash?: string;
}) {
  const [measuring, setMeasuring] = useState(false);
  const { draft } = doc;
  const inventory = useInventory() ?? null;
  const skillDoc = useSkillDocument();
  // Set while leaving a skill with unsaved edits is pending confirmation; runs the navigation once confirmed.
  const [confirmDiscard, setConfirmDiscard] = useState<(() => void) | null>(null);
  const guarded = (action: () => void) => {
    if (skillDoc.path && skillDoc.dirty) setConfirmDiscard(() => action);
    else action();
  };
  // With no Workflow open, the Workflows band starts open so one can be chosen or created.
  const [band, setBand] = useState<string | null>(doc.id ? null : "workflows");
  const [startFrom, setStartFrom] = useState<string | undefined>();
  const workflowTemplates = useWorkflowTemplates();
  const ghost = band === "workflows" ? workflowTemplates.find((t) => t.id === startFrom) : undefined;
  // With no Workflows at all, the name field for a new one has focus.
  const loaded = useLoadedWorkflows();
  const focusNewName = loaded !== undefined && loaded.length === 0 && !doc.id ? 1 : 0;

  // Selection and the delete confirmation belong to one draft: when the draft is replaced by the file's content,
  // or the Workflow is deleted, they start again.
  const [view, setView] = useState<{
    loads: number;
    selection: Selection | null;
    confirmingDelete: boolean;
    /** What the last edit changed beyond what was asked, such as a Context Bound it split. */
    notes: string[];
  }>({ loads: 0, selection: null, confirmingDelete: false, notes: [] });
  const fresh: typeof view =
    view.loads === doc.loads ? view : { loads: doc.loads, selection: null, confirmingDelete: false, notes: [] };
  const { selection, confirmingDelete, notes } = fresh;
  const setSelection = (next: Selection | null) => setView({ ...fresh, loads: doc.loads, selection: next });
  const setConfirmingDelete = (next: boolean) => setView({ ...fresh, loads: doc.loads, confirmingDelete: next });
  const setNotes = (next: string[]) => setView((v) => ({ ...(v.loads === doc.loads ? v : fresh), notes: next }));
  const select = (next: Selection | null) => {
    guarded(() => {
      if (skillDoc.path) skillDoc.close();
      setSelection(next);
      // Selecting a Step or Transition always opens Details, whichever band was open. Clicking empty canvas leaves
      // the dock as it is.
      if (next) setBand("details");
    });
  };
  const selectSkill = (skill: SkillResource) => {
    guarded(() => {
      setSelection({ skill: skill.path });
      void skillDoc.openSkill(skill);
      setBand("details");
    });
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
  const steps = (selection?.steps ?? []).filter((id) => draft?.steps.some((s) => s.id === id));
  const boundId = draft?.contextBounds?.find((b) => b.id === selection?.bound)?.id;
  const transition = draft?.transitions.find((t) => edgeId(t.from, t.to) === selection?.transition);

  // Model Profiles made from a file's own Providers and models, which the Designer should see before they are written.
  const unsaved = unsavedProfiles(draft?.steps ?? [], useModelProfiles());
  const openId = doc.id;
  const openName = draft?.name ?? doc.entry?.workflow?.name ?? openId ?? "";
  const fileProblems = doc.entry?.problems ?? [];

  const details = selection?.skill ? (
    <SkillPanel doc={skillDoc} />
  ) : !draft ? (
    openId ? (
      <>
        <p>
          This file is not a valid Workflow, so it can't be edited here. It reloads when you fix it in your editor. Its
          problems are listed at the top right.
        </p>
      </>
    ) : (
      <p>Open a Workflow to see its settings.</p>
    )
  ) : (
    <>
      {step && (
        <StepPanel
          workflow={draft}
          inventory={inventory}
          stepId={step.id}
          onChange={doc.edit}
          onRenamed={(id) => setSelection({ step: id })}
          onNotice={setNotes}
          problems={doc.problems}
        />
      )}
      {steps.length > 1 && <StepsPanel workflow={draft} steps={steps} onChange={doc.edit} />}
      {boundId && <BoundPanel workflow={draft} boundId={boundId} onChange={doc.edit} />}
      {transition && <TransitionPanel workflow={draft} from={transition.from} to={transition.to} onChange={doc.edit} />}
      {!step && !transition && steps.length < 2 && !boundId && (
        <>
          <p>
            <label>
              Name <input value={draft.name} onChange={(e) => doc.edit({ ...draft, name: e.target.value })} />
            </label>
          </p>
          <WorkflowPanel workflow={draft} inventory={inventory} onChange={doc.edit} />
        </>
      )}
    </>
  );

  return (
    <div className="dock-layout">
      {confirmDiscard && (
        <div className="discard-confirm" role="alertdialog" aria-label="Discard skill changes">
          <p>Discard unsaved changes to this skill?</p>
          <button
            type="button"
            className="danger"
            onClick={() => {
              const run = confirmDiscard;
              setConfirmDiscard(null);
              skillDoc.close();
              run();
            }}
          >
            Discard
          </button>
          <button type="button" autoFocus onClick={() => setConfirmDiscard(null)}>
            Cancel
          </button>
        </div>
      )}
      <Dock
        bands={[
          {
            id: "workflows",
            label: "Workflows",
            icon: WorkflowsIcon,
            panel: (
              <WorkflowList
                entries={doc.entries.map((w) => ({ id: w.id, name: w.workflow?.name ?? w.id, valid: w.valid }))}
                openId={openId}
                loading={loaded === undefined}
                onOpen={(id) =>
                  guarded(() => {
                    if (skillDoc.path) skillDoc.close();
                    doc.open(id);
                    setBand(null);
                  })
                }
                onCreate={(name, template) =>
                  new Promise<void>((resolve) =>
                    guarded(() => {
                      if (skillDoc.path) skillDoc.close();
                      void doc.create(name, template).then(() => {
                        setBand((open) => (open === "workflows" ? null : open));
                        resolve();
                      });
                    }),
                  )
                }
                onPreview={setStartFrom}
                focusNewName={focusNewName}
              />
            ),
          },
          {
            id: "inventory",
            label: "Inventory",
            icon: InventoryIcon,
            panel: (
              <InventoryScreen
                onAddStep={draft ? doc.addStep : undefined}
                onSkillClick={selectSkill}
                onSkillCreated={selectSkill}
              />
            ),
          },
          {
            id: "details",
            label: "Details",
            icon: DetailsIcon,
            panel: <div className="details-form">{details}</div>,
          },
        ]}
        openId={band}
        onChange={setBand}
      />
      <section aria-label="Workflow editor" className="dock-content">
        <h2>Workflow editor</h2>
        {unsaved.length > 0 && (
          <p className="new-profiles" role="status" aria-label="New Model Profiles">
            New from this file, kept when you save: {unsaved.join(", ")}.{" "}
            <button type="button" onClick={() => openSettings()}>
              Review Model Profiles
            </button>
          </p>
        )}
        {openId && (
          <ProblemsPopup
            // Its own for each Workflow, so one opened for one is not open for the next.
            key={`${openId}:${!!draft}`}
            defaultOpen={!draft}
            problems={draft ? doc.problems : fileProblems.map((message) => ({ message }))}
            heading={draft ? "this Workflow can't run until they are fixed" : "this file can't be shown on the canvas"}
            onSelectStep={draft ? (id) => select({ step: id }) : undefined}
          />
        )}
        {ghost && (
          <div className="template-ghost" aria-hidden="true">
            <GraphPreview workflow={ghost.workflow} />
          </div>
        )}
        {!openId && (
          <p className="canvas-empty">
            No Workflow open. Choose one in the Workflows panel on the left, or create one there.
          </p>
        )}
        {openId && draft && (
          <WorkflowCanvas
            key={openId}
            workflow={draft}
            problems={doc.problems}
            selectedStep={selection?.step}
            selectedSteps={selection?.steps}
            selectedBound={selection?.bound}
            onNotice={setNotes}
            selectedTransition={selection?.transition}
            onChange={doc.edit}
            onSelect={select}
          />
        )}
        <ActionBar label="Workflow actions" title={openName}>
          {draft && <ActionCircle label="Save" icon={SaveIcon} onClick={() => void doc.save()} />}
          {draft && openId && <ActionCircle label="Measure" icon={MeasureIcon} onClick={() => setMeasuring(true)} />}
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
                <span>Delete {openName} and its file?</span>
                <button type="button" className="danger" onClick={() => void doc.remove()}>
                  Delete
                </button>
                <button type="button" autoFocus onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <ActionCircle label="Delete Workflow" icon={DeleteIcon} onClick={() => setConfirmingDelete(true)} />
            ))}
          {openId && <MeasurementNote workflowId={openId} setupHash={setupHash} dirty={doc.dirty} />}
          {doc.status && (
            <span className="status-pill" role="status">
              {doc.status}
            </span>
          )}
          {notes.length > 0 && (
            <span className="status-pill" role="status" aria-label="Context Bound changes">
              {notes.join(" ")}{" "}
              <button type="button" onClick={() => setNotes([])}>
                Dismiss
              </button>
            </span>
          )}
          {doc.fileChanged && (
            <span className="status-pill" role="alert">
              The file changed on disk. Save overwrites it; reloading drops your edits.{" "}
              <button type="button" onClick={doc.reload}>
                Reload from file
              </button>
            </span>
          )}
        </ActionBar>
      </section>
      {measuring && openId && (
        <MeasureSheet
          workflowId={openId}
          dirty={doc.dirty}
          onSave={doc.save}
          onClose={() => setMeasuring(false)}
          onStarted={(id) => {
            setMeasuring(false);
            showInBenchmarkMode({ kind: "run", id });
          }}
        />
      )}
      <GuidePanel guide={guide} />
    </div>
  );
}
