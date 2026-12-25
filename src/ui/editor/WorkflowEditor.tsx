import { useEffect, useRef, useState } from "react";
import type { SkillResource } from "../../engine/index.js";
import { ActionBar, ActionCircle } from "../action-bar.js";
import { useBandSize } from "../band-size.js";
import { Dock } from "../dock.js";
import { GuidePanel } from "../guide/guide-panel.js";
import type { useGuide } from "../guide/use-guide.js";
import { InventoryScreen } from "../inventory.js";
import { WorkflowProblems } from "../workflow-problems.js";
import { transitionWarnings, workflowWarnings } from "../../engine/validation.js";
import { unsavedProfiles } from "../model-profile-options.js";
import { openSettings } from "../settings/open-settings.js";
import { useInventory, useModelProfiles } from "../use-live-data.js";
import { openWorkflowSwitcher } from "../workflow-switcher.js";
import { WorkflowCanvas } from "./canvas.js";
import { boundOf } from "./context-bounds.js";
import { edgeId } from "./geometry.js";
import { Outline, type OutlineSubject } from "./outline.js";
import { MeasurementNote } from "./measurement-note.js";
import { BoundPanel, StepsPanel } from "./bound-panels.js";
import { StepPanel, TransitionPanel, WorkflowPanel } from "./panels.js";
import { SkillPanel } from "./skill-panel.js";
import { useSkillDocument } from "./use-skill-document.js";
import type { useWorkflowDocument } from "./use-workflow-document.js";
import { DeleteConfirm } from "./delete-confirm.js";
import { Notice } from "../notice.js";

/** Remembers in the browser that the Guide was left open, across a visit to another mode and a reload. */
const GUIDE_OPEN = "telemachus.guidePanelOpen";

const GuideIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM9.5 9.5a2.5 2.5 0 115 0c0 1.5-2.5 2-2.5 3.5M12 16v1.5" />
  </svg>
);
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
const OutlineIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
);

type Selection = {
  step?: string;
  steps?: string[];
  bound?: string;
  transition?: string;
  skill?: string;
  /** Everything in the Outline is closed. With no selection at all, the Workflow's own settings are open. */
  closed?: boolean;
};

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
  const { draft } = doc;
  const inventory = useInventory() ?? null;
  const skillDoc = useSkillDocument();
  // Set while leaving a skill with unsaved edits is pending confirmation; runs the navigation once confirmed.
  const [confirmDiscard, setConfirmDiscard] = useState<(() => void) | null>(null);
  const guarded = (action: () => void) => {
    if (skillDoc.path && skillDoc.dirty) setConfirmDiscard(() => action);
    else action();
  };
  const [band, setBand] = useState<string | null>(() => (localStorage.getItem(GUIDE_OPEN) === "true" ? "guide" : null));
  const size = useBandSize("builder", band);
  useEffect(() => localStorage.setItem(GUIDE_OPEN, String(band === "guide")), [band]);
  // Another Workflow opened from the switcher: a skill left open closes with the old one, unless it has unsaved edits.
  const shownWorkflow = useRef(doc.id);
  useEffect(() => {
    if (doc.id === shownWorkflow.current) return;
    shownWorkflow.current = doc.id;
    if (skillDoc.path && !skillDoc.dirty) skillDoc.close();
    // Only a change of Workflow matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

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
      // Selecting a Step or Transition always opens the Outline, whichever band was open. Clicking empty canvas leaves
      // the dock as it is.
      if (next) setBand("outline");
    });
  };
  const selectSkill = (skill: SkillResource) => {
    guarded(() => {
      setSelection({ skill: skill.path });
      void skillDoc.openSkill(skill);
      setBand("outline");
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
  const profiles = useModelProfiles();
  const unsaved = unsavedProfiles(draft?.steps ?? [], profiles);
  const openId = doc.id;
  const openName = draft?.name ?? doc.entry?.workflow?.name ?? openId ?? "";
  const fileProblems = doc.entry?.problems ?? [];

  const subject: OutlineSubject | null = selection?.skill
    ? { kind: "skill", name: skillDoc.draft?.name ?? "Skill" }
    : step
      ? { kind: "step", id: step.id }
      : steps.length > 1
        ? { kind: "steps", count: steps.length }
        : boundId
          ? { kind: "bound", id: boundId }
          : transition
            ? { kind: "transition", id: edgeId(transition.from, transition.to) }
            : selection?.closed
              ? null
              : { kind: "workflow" };
  const settings = selection?.skill ? (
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
      {steps.length > 1 && <StepsPanel workflow={draft} steps={steps} onChange={doc.edit} onNotice={setNotes} />}
      {boundId && <BoundPanel workflow={draft} boundId={boundId} onChange={doc.edit} onNotice={setNotes} />}
      {transition && <TransitionPanel workflow={draft} from={transition.from} to={transition.to} onChange={doc.edit} />}
      {subject?.kind === "workflow" && (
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
            id: "guide",
            label: "Guide",
            icon: GuideIcon,
            panel: <GuidePanel guide={guide} />,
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
            id: "outline",
            label: "Outline",
            icon: OutlineIcon,
            panel:
              draft || subject?.kind === "skill" ? (
                <Outline
                  workflow={draft}
                  subject={subject}
                  onSelect={(to) => select(to.kind === "workflow" ? null : { [to.kind]: to.id })}
                  onClose={() => select({ closed: true })}
                >
                  {settings}
                </Outline>
              ) : (
                <div className="details-form">{settings}</div>
              ),
          },
        ]}
        openId={band}
        onChange={setBand}
        size={size}
      />
      <section aria-label="Workflow editor" className="dock-content">
        <h2>Workflow editor</h2>
        {unsaved.length > 0 && (
          <Notice level="info" className="new-profiles" id="new-model-profiles">
            New from this file, kept when you save: {unsaved.join(", ")}.{" "}
            <button type="button" onClick={() => openSettings()}>
              Review Model Profiles
            </button>
          </Notice>
        )}
        {/* A warning about a Transition, or about a Step in no Context Bound, has no outline on the canvas to hang on, so
            it goes in the messages sign. */}
        {openId &&
          draft &&
          workflowWarnings(draft, profiles)
            .filter((w) => w.step && !boundOf(draft, w.step))
            .map(({ message }) => (
              <Notice key={message} level="warning">
                {message}
              </Notice>
            ))}
        {openId &&
          draft &&
          transitionWarnings(draft).map(({ from, to, message }) => (
            <Notice key={`${from}:${to}`} level="warning">
              {message}
            </Notice>
          ))}
        {openId && (
          <WorkflowProblems
            // Its own for each Workflow, so one opened for one is not open for the next.
            key={`${openId}:${!!draft}`}
            defaultOpen={!draft}
            problems={draft ? doc.problems : fileProblems.map((message) => ({ message }))}
            heading={draft ? "this Workflow can't run until they are fixed" : "this file can't be shown on the canvas"}
            onSelectStep={draft ? (id) => select({ step: id }) : undefined}
          />
        )}
        {!openId && (
          <div className="canvas-empty">
            <p>No Workflow open.</p>
            <button type="button" onClick={() => openWorkflowSwitcher()}>
              Open a Workflow
            </button>
            <button type="button" className="primary" onClick={() => openWorkflowSwitcher({ create: true })}>
              Create a new Workflow
            </button>
          </div>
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
          {openId &&
            (confirmingDelete ? (
              <DeleteConfirm
                workflowId={openId}
                name={openName}
                onDelete={(benchmark) => void doc.remove(benchmark)}
                onCancel={() => setConfirmingDelete(false)}
              />
            ) : (
              <ActionCircle label="Delete Workflow" icon={DeleteIcon} onClick={() => setConfirmingDelete(true)} />
            ))}
          {/* It makes room for the question, which would push it under the messages sign. */}
          {openId && !confirmingDelete && (
            <MeasurementNote workflowId={openId} setupHash={setupHash} dirty={doc.dirty} />
          )}
        </ActionBar>
        {/* Messages sit in the page's flow, below the action bar, so that they never cover its buttons. */}
        {doc.status && <Notice level="info">{doc.status}</Notice>}
        {notes.length > 0 && (
          <Notice level="info" onDismiss={() => setNotes([])}>
            {notes.join(" ")}
          </Notice>
        )}
        {doc.fileChanged && (
          <Notice
            level="warning"
            action={
              <button type="button" onClick={doc.reload}>
                Reload from file
              </button>
            }
          >
            The file changed on disk. Save overwrites it; reloading drops your edits.
          </Notice>
        )}
      </section>
    </div>
  );
}
