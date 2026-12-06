import { useState } from "react";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { Dock } from "./dock.js";
import { withLayout, WorkflowCanvas } from "./editor/canvas.js";
import { approvalsLabel } from "./mode-toggle.js";
import { PerformanceScreen } from "./performance.js";
import { ProblemsPopup } from "./problems-popup.js";
import { RunView } from "./run-view.js";
import type { PendingApproval, WorkflowEntry } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { api, errorMessage } from "./api.js";
import { useRuns, useWorkflows } from "./use-live-data.js";
import { VersionBadge } from "./version-badge.js";

function RunForm({ entry, onStarted }: { entry: WorkflowEntry; onStarted: (id: string) => void }) {
  const decls = entry.workflow?.inputs ?? [];
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const inputs: Record<string, unknown> = {};
    for (const d of decls) {
      const v = values[d.name];
      if (d.type === "boolean") inputs[d.name] = v === true;
      else if (v !== undefined && v !== "") inputs[d.name] = d.type === "number" ? Number(v) : v;
    }
    try {
      const { id } = await api.runs.start(entry.id, inputs);
      setError(null);
      onStarted(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <form onSubmit={submit} aria-label="Run Inputs">
      <h3>{entry.workflow?.name}</h3>
      {decls.map((d) => (
        <p key={d.name}>
          <label>
            {d.name}
            {d.required ? " *" : ""}{" "}
            {d.type === "boolean" ? (
              <input type="checkbox" onChange={(e) => setValues({ ...values, [d.name]: e.target.checked })} />
            ) : (
              <input
                type={d.type === "number" ? "number" : "text"}
                step="any"
                required={d.required}
                onChange={(e) => setValues({ ...values, [d.name]: e.target.value })}
              />
            )}
          </label>
          {d.description && <small> {d.description}</small>}
        </p>
      ))}
      {error && <p role="alert">{error}</p>}
      <button type="submit">Start Run</button>
    </form>
  );
}

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const StartIcon = svgIcon("M7 4l13 8-13 8z");
const RunsIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const PerformanceIcon = svgIcon("M4 20V10M10 20V4M16 20v-8M22 20H2");

type RunBand = "start" | "runs" | "performance";

/** Run mode: start Runs, follow them, and read Performance, in the same dock as Builder mode. */
export function RunMode({
  approvals,
  openWorkflowId = null,
  openLayout,
}: {
  approvals: PendingApproval[];
  /** The Workflow open in Builder mode, already selected here. */
  openWorkflowId?: string | null;
  /** Where Builder mode has its Steps, saved or not. Positions have no effect on Runs. */
  openLayout?: Workflow["layout"];
}) {
  const workflows = useWorkflows();
  const history = useRuns();
  const [selected, setSelected] = useState<string | null>(openWorkflowId);
  // `nth` counts the openings, so a Run opened again is read afresh: a finished one then shows all its details.
  const [opened, setOpened] = useState<{ id: string; started: boolean; nth: number } | null>(null);
  const open = (id: string, started: boolean) => setOpened((o) => ({ id, started, nth: (o?.nth ?? 0) + 1 }));
  const openExisting = (id: string) => open(id, false);
  const [band, setBand] = useState<RunBand | null>(null);
  const entry = workflows.find((w) => w.id === selected);
  const shown = entry?.workflow && withLayout(entry.workflow, entry.id === openWorkflowId ? openLayout : undefined);

  const startPanel = (
    <>
      {workflows.length === 0 && <p>No Workflows found under .telemachus/workflows.</p>}
      <ul>
        {workflows.map((w) => (
          <li key={w.id}>
            {/* A Workflow with problems is listed and shown too, so the Operator sees what to fix; it just can't start. */}
            <button aria-current={w.id === selected} onClick={() => setSelected(w.id)}>
              {w.workflow?.name ?? w.id}
              {!w.valid && <small> (can't run yet)</small>}
            </button>
          </li>
        ))}
      </ul>
      {entry?.valid && (
        <RunForm
          key={entry.id}
          entry={entry}
          onStarted={(id) => {
            open(id, true);
            setBand(null);
          }}
        />
      )}
    </>
  );

  const runsPanel = (
    <>
      <section aria-label="Pending approvals" className="pinned">
        <h3>Pending approvals</h3>
        {approvals.length === 0 && <p>No Runs are waiting for you.</p>}
        <ul>
          {approvals.map((a) => (
            <li key={a.runId}>
              <button onClick={() => openExisting(a.runId)}>
                {a.workflowName}: approve Step {a.step}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Run history">
        <h3>Run history</h3>
        {history.length === 0 && <p>No Runs yet.</p>}
        <ul>
          {history.map((r) => (
            <li key={r.id}>
              <button onClick={() => openExisting(r.id)}>
                {r.workflowName} {r.startedAt} {r.status}
              </button>{" "}
              <VersionBadge run={r} /> <code>{JSON.stringify(r.inputs)}</code>
            </li>
          ))}
        </ul>
      </section>
    </>
  );

  return (
    <div className="dock-layout">
      <Dock
        bands={[
          { id: "start", label: "Start Run", icon: StartIcon, panel: startPanel },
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
            panel: <PerformanceScreen />,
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
            started={opened.started}
            openWorkflowId={openWorkflowId}
            openLayout={openLayout}
          />
        ) : (
          <section aria-label="Run view">
            {entry && shown && <WorkflowCanvas key={entry.id} workflow={shown} readOnly />}
            {entry && !entry.valid && (
              <ProblemsPopup
                problems={entry.issues ?? (entry.problems ?? []).map((message) => ({ message }))}
                heading={
                  entry.workflow
                    ? "this Workflow can't run until they are fixed in Builder mode"
                    : "this file can't be shown or run"
                }
              />
            )}
            <ActionBar label="Run actions" title={shown?.name}>
              {entry?.valid ? (
                <ActionCircle className="start" label="Run inputs" icon={StartIcon} onClick={() => setBand("start")} />
              ) : null}
            </ActionBar>
          </section>
        )}
      </div>
    </div>
  );
}
