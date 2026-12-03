import { useEffect, useState } from "react";
import { ActionBar } from "./action-bar.js";
import { Dock } from "./dock.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { EmptyState, RunIllustration } from "./empty-state.js";
import { approvalsLabel } from "./mode-toggle.js";
import { PerformanceScreen } from "./performance.js";
import { RunView } from "./run-view.js";
import type { PendingApproval, RunRecord, WorkflowEntry } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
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

/** Runs waiting at an approval Guard. One source for the Runs band and the mode toggle badge. */
export function usePendingApprovals(): PendingApproval[] {
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  useEffect(() => {
    // A failed poll keeps the last count; the next poll tries again.
    const load = () =>
      api.approvals
        .list()
        .then(setApprovals)
        .catch(() => {});
    void load();
    // Runs pause and resume out of sight, so keep the count fresh in both modes.
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, []);
  return approvals;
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
export function RunMode({ approvals }: { approvals: PendingApproval[] }) {
  const [workflows, setWorkflows] = useState<WorkflowEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [band, setBand] = useState<RunBand | null>(null);
  const [history, setHistory] = useState<RunRecord[]>([]);
  const loadHistory = () => api.runs.list().then(setHistory);
  useEffect(() => {
    void api.workflows.list().then(setWorkflows);
    void loadHistory();
    const timer = setInterval(() => void loadHistory(), 3000);
    return () => clearInterval(timer);
  }, []);
  const entry = workflows.find((w) => w.id === selected);

  const startPanel = (
    <>
      {workflows.length === 0 && <p>No Workflows found under .telemachus/workflows.</p>}
      <ul>
        {workflows.map((w) => (
          <li key={w.id}>
            {w.valid ? (
              <button aria-current={w.id === selected} onClick={() => setSelected(w.id)}>
                {w.workflow?.name ?? w.id}
              </button>
            ) : (
              <span>
                {w.id} (not runnable: {w.problems?.join("; ")})
              </span>
            )}
          </li>
        ))}
      </ul>
      {entry?.workflow && <WorkflowCanvas workflow={entry.workflow} readOnly />}
      {entry?.valid && (
        <RunForm
          key={entry.id}
          entry={entry}
          onStarted={(id) => {
            setRunId(id);
            setBand(null);
            setTimeout(loadHistory, 500);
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
              <button onClick={() => setRunId(a.runId)}>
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
              <button onClick={() => setRunId(r.id)}>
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
      <div className="dock-content">
        {runId ? (
          <RunView key={runId} runId={runId} />
        ) : (
          <section aria-label="Run view">
            <EmptyState
              illustration={<RunIllustration />}
              title="No Run selected"
              action="Start a Run"
              onAction={() => setBand("start")}
            />
            <ActionBar label="Run actions">{null}</ActionBar>
          </section>
        )}
      </div>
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
            openWidth: "wide",
            panel: <PerformanceScreen />,
          },
        ]}
        openId={band}
        onChange={setBand}
      />
    </div>
  );
}
