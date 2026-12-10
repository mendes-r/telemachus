import { useState } from "react";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { Dock } from "./dock.js";
import { withLayout, WorkflowCanvas } from "./editor/canvas.js";
import { approvalsLabel } from "./mode-toggle.js";
import { failureOf, OpenSettingsButton, UnusableModelProfiles, type Failure } from "./model-profile-refusal.js";
import { PerformanceScreen } from "./performance.js";
import { ProblemsPopup } from "./problems-popup.js";
import { RunView } from "./run-view.js";
import { SettingsButton } from "./settings/settings-button.js";
import type { PendingApproval, RunRecord, WorkflowEntry } from "../engine/index.js";
import { isFinished } from "../engine/run-state.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { api, errorMessage } from "./api.js";
import { when } from "./format.js";
import { useLoadedRuns, useLoadedWorkflows } from "./use-live-data.js";

/**
 * The green triangle beside the Workflow's name. It starts the Run at once, or first asks, under the name, for the Run
 * Inputs the Workflow declares.
 */
function useStartRun(entry: WorkflowEntry | undefined, onStarted: (id: string) => void, onOpenSettings: () => void) {
  const decls = entry?.workflow?.inputs ?? [];
  const [asking, setAsking] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  // Why the last start failed, and of which Workflow: another one doesn't show it.
  const [failure, setFailure] = useState<(Failure & { id: string }) | null>(null);
  // A start takes a moment, and a second press would start a second Run.
  const [starting, setStarting] = useState(false);
  const open = !!entry && asking === entry.id;
  const error = failure && failure.id === entry?.id ? failure : null;

  async function start() {
    if (starting) return;
    const inputs: Record<string, unknown> = {};
    for (const d of decls) {
      const v = values[d.name];
      if (d.type === "boolean") inputs[d.name] = v === true;
      else if (v !== undefined && v !== "") inputs[d.name] = d.type === "number" ? Number(v) : v;
    }
    setStarting(true);
    try {
      const { id } = await api.runs.start(entry!.id, inputs);
      setAsking(null);
      setFailure(null);
      onStarted(id);
    } catch (e) {
      setFailure({ id: entry!.id, ...failureOf(e) });
    }
    setStarting(false);
  }

  function press() {
    setFailure(null);
    if (decls.length === 0) return void start();
    setValues({});
    setAsking(open ? null : entry!.id);
  }

  const form = (open || error) && (
    <div className="start-popup" onKeyDown={(e) => e.key === "Escape" && setAsking(null)}>
      {open && (
        <form
          aria-label="Run Inputs"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          {decls.map((d, i) => (
            <label key={d.name}>
              <span>
                {d.name}
                {d.required ? " *" : ""}
              </span>
              {d.type === "boolean" ? (
                <input
                  type="checkbox"
                  autoFocus={i === 0}
                  onChange={(e) => setValues({ ...values, [d.name]: e.target.checked })}
                />
              ) : (
                <input
                  type={d.type === "number" ? "number" : "text"}
                  step="any"
                  autoFocus={i === 0}
                  required={d.required}
                  onChange={(e) => setValues({ ...values, [d.name]: e.target.value })}
                />
              )}
              {d.description && <small>{d.description}</small>}
            </label>
          ))}
          <button type="submit" disabled={starting}>
            {starting ? "Starting…" : "Start Run"}
          </button>
        </form>
      )}
      {error?.unusable ? (
        <UnusableModelProfiles problems={error.unusable} onOpenSettings={onOpenSettings} />
      ) : (
        error && <p role="alert">{error.message}</p>
      )}
    </div>
  );
  return { press, form, starting };
}

/** The Run history, with a way to take a finished Run out of it. */
function History({
  runs,
  openId,
  onOpen,
  onDeleted,
}: {
  /** Undefined until the history has arrived. */
  runs: RunRecord[] | undefined;
  openId: string | null;
  onOpen: (id: string) => void;
  onDeleted: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function remove(id: string) {
    try {
      await api.runs.remove(id);
      setError(null);
      onDeleted(id);
    } catch (e) {
      setError(errorMessage(e));
    }
    setConfirming(null);
  }
  return (
    <section aria-label="Run history">
      <h3>Run history</h3>
      {!runs?.length && (
        <p className="field-note" role="status">
          {runs ? "No Runs yet." : "Loading Runs…"}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <ul className="run-history">
        {runs?.map((r) => (
          <li key={r.id}>
            <div className="run-history-row">
              <button
                type="button"
                className="run-history-open"
                aria-current={r.id === openId}
                onClick={() => onOpen(r.id)}
              >
                <strong>{r.workflowName}</strong>
                <small>
                  {when(r.startedAt)} ·{" "}
                  <span className="run-status" data-status={r.status}>
                    {r.status}
                  </span>
                </small>
              </button>
              {isFinished(r.status) && (
                <button
                  type="button"
                  className="icon-only run-history-delete"
                  aria-label={`Delete ${r.workflowName} Run of ${when(r.startedAt)}`}
                  title="Delete from history"
                  onClick={() => setConfirming(r.id)}
                >
                  {DeleteIcon}
                </button>
              )}
            </div>

            {confirming === r.id && (
              <div
                className="run-history-confirm"
                role="group"
                aria-label="Confirm delete"
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  setConfirming(null);
                }}
              >
                <span>
                  Delete this Run from history?{r.branch && !r.discarded ? ` Its branch ${r.branch} is kept.` : ""}
                </span>
                <button type="button" className="danger" onClick={() => void remove(r.id)}>
                  Delete
                </button>
                <button type="button" autoFocus onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const StartIcon = svgIcon("M7 4l13 8-13 8z");
const WorkflowsIcon = svgIcon("M3 4h7v6H3zM14 14h7v6h-7zM10 7h7v7");
const DeleteIcon = svgIcon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13");
const RunsIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const PerformanceIcon = svgIcon("M4 20V10M10 20V4M16 20v-8M22 20H2");

type RunBand = "workflows" | "runs" | "performance";

/** Run mode: start Runs, follow them, and read Performance, in the same dock as Builder mode. */
export function RunMode({
  approvals,
  openWorkflowId = null,
  openLayout,
  onOpenSettings,
}: {
  approvals: PendingApproval[];
  /** Opens the settings view, where Model Profiles and Connections are fixed. */
  onOpenSettings: () => void;
  /** The Workflow open in Builder mode, already selected here. */
  openWorkflowId?: string | null;
  /** Where Builder mode has its Steps, saved or not. Positions have no effect on Runs. */
  openLayout?: Workflow["layout"];
}) {
  const loadedWorkflows = useLoadedWorkflows();
  const workflows = loadedWorkflows ?? [];
  const history = useLoadedRuns();
  const [selected, setSelected] = useState<string | null>(openWorkflowId);
  // `nth` counts the openings, so a Run opened again is read afresh: a finished one then shows all its details.
  const [opened, setOpened] = useState<{ id: string; nth: number } | null>(null);
  const open = (id: string) => setOpened((o) => ({ id, nth: (o?.nth ?? 0) + 1 }));
  const [band, setBand] = useState<RunBand | null>(null);
  const entry = workflows.find((w) => w.id === selected);
  const shown = entry?.workflow && withLayout(entry.workflow, entry.id === openWorkflowId ? openLayout : undefined);

  const start = useStartRun(
    entry?.valid ? entry : undefined,
    (id) => {
      open(id);
      setBand(null);
    },
    onOpenSettings,
  );
  const modelProfileProblem = entry?.issues?.some(
    (i) => i.rule === "unusable-model-profile" || i.rule === "unknown-model-profile",
  );

  const workflowsPanel = (
    <div className="workflow-list">
      {workflows.length === 0 && (
        <p className="field-note" role="status">
          {loadedWorkflows ? "No Workflows yet. Create one in Builder mode." : "Loading Workflows…"}
        </p>
      )}
      <ul>
        {workflows.map((w) => (
          <li key={w.id}>
            {/* A Workflow with problems is listed and shown too, so the Operator sees what to fix; it just can't start. */}
            <button
              aria-current={w.id === selected}
              onClick={() => {
                setSelected(w.id);
                // Back to the Workflow itself, where its start button is.
                setOpened(null);
              }}
            >
              {w.workflow?.name ?? w.id}
              {!w.valid && <small> (has problems)</small>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const runsPanel = (
    <>
      {approvals.length > 0 && (
        <section aria-label="Pending approvals" className="pinned">
          <h3>Pending approvals</h3>
          <ul className="run-approvals">
            {approvals.map((a) => (
              <li key={a.runId}>
                <button onClick={() => open(a.runId)}>
                  {a.workflowName}: approve {a.step}
                  <small>Started {when(a.startedAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <History
        runs={history}
        openId={opened?.id ?? null}
        onOpen={open}
        onDeleted={(id) => setOpened((o) => (o?.id === id ? null : o))}
      />
    </>
  );

  return (
    <div className="dock-layout">
      <Dock
        bands={[
          { id: "workflows", label: "Workflows", icon: WorkflowsIcon, panel: workflowsPanel },
          {
            id: "runs",
            label: "Runs",
            icon: RunsIcon,
            badge: approvals.length,
            badgeLabel: approvalsLabel(approvals.length),
            panel: runsPanel,
          },
          {
            id: "performance",
            label: "Performance",
            icon: PerformanceIcon,
            panel: <PerformanceScreen runId={opened?.id ?? null} />,
          },
        ]}
        openId={band}
        onChange={setBand}
      />
      <div className="dock-content">
        {opened ? (
          <RunView
            key={opened.nth}
            runId={opened.id}
            openWorkflowId={openWorkflowId}
            openLayout={openLayout}
            onOpenSettings={onOpenSettings}
          />
        ) : (
          <section aria-label="Run view">
            <SettingsButton />
            {entry && shown && <WorkflowCanvas key={entry.id} workflow={shown} readOnly />}
            {entry && !entry.valid && (
              <ProblemsPopup
                key={entry.id}
                defaultOpen={!entry.workflow}
                problems={entry.issues ?? (entry.problems ?? []).map((message) => ({ message }))}
                heading={
                  entry.workflow
                    ? "this Workflow can't run until they are fixed in Builder mode"
                    : "this file can't be shown or run"
                }
                action={modelProfileProblem && <OpenSettingsButton onClick={onOpenSettings} />}
              />
            )}
            <ActionBar label="Run actions" title={shown?.name}>
              {entry?.valid ? (
                <ActionCircle
                  className="start"
                  label="Start Run"
                  icon={StartIcon}
                  onClick={start.press}
                  disabled={start.starting}
                />
              ) : null}
            </ActionBar>
            {start.form}
          </section>
        )}
      </div>
      {/* Builder mode has the Guide's tab here. Keeping its width means the graph does not move on a mode switch. */}
      {!opened && <div className="side-panel hidden" aria-hidden="true" />}
    </div>
  );
}
