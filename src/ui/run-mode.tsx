import { useEffect, useState } from "react";
import { WorkflowCanvas } from "./editor/canvas.js";
import { RunView } from "./run-view.js";
import type { RunSummary, WorkflowEntry } from "./types.js";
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
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workflowId: entry.id, inputs }),
    });
    const body = await res.json();
    if (!res.ok) return setError(body.error);
    setError(null);
    onStarted(body.id);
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

export function RunMode() {
  const [workflows, setWorkflows] = useState<WorkflowEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const loadHistory = () =>
    fetch("/api/runs")
      .then((r) => r.json())
      .then(setHistory);
  const [approvals, setApprovals] = useState<{ runId: string; workflowName: string; step: string }[]>([]);
  const loadApprovals = () =>
    fetch("/api/approvals")
      .then((r) => r.json())
      .then(setApprovals)
      .catch(() => {});
  useEffect(() => {
    fetch("/api/workflows")
      .then((r) => r.json())
      .then(setWorkflows);
    void loadHistory();
    void loadApprovals();
    // Runs pause and resume out of sight, so keep the lists fresh.
    const timer = setInterval(() => {
      void loadHistory();
      void loadApprovals();
    }, 3000);
    return () => clearInterval(timer);
  }, []);
  const entry = workflows.find((w) => w.id === selected);
  return (
    <>
      <section aria-label="Workflows">
        <h2>Workflows</h2>
        {workflows.length === 0 && <p>No Workflows found under .telemachus/workflows.</p>}
        <ul>
          {workflows.map((w) => (
            <li key={w.id}>
              {w.valid ? (
                <button onClick={() => setSelected(w.id)}>{w.workflow?.name ?? w.id}</button>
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
              setTimeout(loadHistory, 500);
            }}
          />
        )}
      </section>
      <section aria-label="Pending approvals">
        <h2>Pending approvals</h2>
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
      {runId ? (
        <RunView runId={runId} />
      ) : (
        <section aria-label="Run view">
          <h2>Run view</h2>
          <p>Start a Run to watch it here.</p>
        </section>
      )}
      <section aria-label="Run history">
        <h2>Run history</h2>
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
}
