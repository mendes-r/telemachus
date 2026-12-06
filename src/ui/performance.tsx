import { useState } from "react";
import type { RunPerformance, StepPerformance } from "../engine/index.js";
import { cost, num, secs } from "./format.js";
import { usePerformance } from "./use-live-data.js";

const mean = (scores: StepPerformance["scores"]) => {
  const ok = scores.flatMap((s) => (s.score === undefined ? [] : [s.score]));
  return ok.length ? (ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(2) : "-";
};

function TraceLink({ href }: { href?: string }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      Trace
    </a>
  ) : null;
}

function RunDetail({ run }: { run: RunPerformance }) {
  return (
    <table aria-label={`Steps of Run ${run.runId}`}>
      <thead>
        <tr>
          <th>Step</th>
          <th>Cost</th>
          <th>Tokens in/out</th>
          <th>Latency</th>
          <th>Attempts</th>
          <th>Turns</th>
          <th>Questions</th>
          <th>Waited</th>
          <th>Eval score</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {Object.entries(run.steps).map(([id, s]) => (
          <tr key={id}>
            <td>{id}</td>
            <td>{cost(s)}</td>
            <td>
              {s.inputTokens} / {s.outputTokens}
            </td>
            <td>{secs(s.latencyMs)}</td>
            <td>{s.attempts}</td>
            <td>{s.turns}</td>
            <td>{s.questions}</td>
            <td>{secs(s.waitedMs)}</td>
            <td>{mean(s.scores)}</td>
            <td>
              <TraceLink href={s.traceUrl} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Run mode's Performance screen. Reads only /api/performance, which reads only the Run store. */
export function PerformanceScreen() {
  // Fetched again whenever a Run changes: the figures come only from the Run store.
  const data = usePerformance();
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <p>Loading performance...</p>;
  const openRun = data.runs.find((r) => r.runId === open);
  return (
    <>
      <h3>Runs</h3>
      {data.runs.length === 0 ? (
        <p>No Runs yet.</p>
      ) : (
        <table aria-label="Run performance">
          <thead>
            <tr>
              <th>Workflow</th>
              <th>Started</th>
              <th>Version</th>
              <th>Status</th>
              <th>Cost</th>
              <th>Tokens in/out</th>
              <th>Latency</th>
              <th>Attempts</th>
              <th>Turns</th>
              <th>Questions</th>
              <th>Waited</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.runs.map((r) => (
              <tr key={r.runId}>
                <td>{r.workflowName}</td>
                <td>{new Date(r.startedAt).toLocaleString()}</td>
                <td>{r.draft ? "Draft" : (r.workflowVersion ?? "-").slice(0, 7)}</td>
                <td>{r.status}</td>
                <td>{cost(r.total)}</td>
                <td>
                  {r.total.inputTokens} / {r.total.outputTokens}
                </td>
                <td>{secs(r.total.latencyMs)}</td>
                <td>{r.total.attempts}</td>
                <td>{r.total.turns}</td>
                <td>{r.total.questions}</td>
                <td>{secs(r.total.waitedMs)}</td>
                <td>
                  <button aria-expanded={open === r.runId} onClick={() => setOpen(open === r.runId ? null : r.runId)}>
                    Steps
                  </button>{" "}
                  <TraceLink href={r.traceUrl} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {openRun && <RunDetail run={openRun} />}

      <h3>Workflow Versions</h3>
      <p>Mean per Run over succeeded Runs. Draft Runs are left out.</p>
      {data.workflows.length === 0 && <p>No committed Workflow Versions have run yet.</p>}
      {data.workflows.map((wf) => {
        const stepIds = [...new Set(wf.versions.flatMap((v) => Object.keys(v.steps)))];
        return (
          <table key={wf.workflowId} aria-label={`Versions of ${wf.workflowName}`}>
            <caption>{wf.workflowName}</caption>
            <thead>
              <tr>
                <th>Figure</th>
                {wf.versions.map((v) => (
                  <th key={v.version}>
                    {v.version.slice(0, 7)} ({v.runCount} {v.runCount === 1 ? "Run" : "Runs"})
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Cost</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>{cost(v.mean)}</td>
                ))}
              </tr>
              <tr>
                <th>Tokens in/out</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>
                    {num(v.mean.inputTokens)} / {num(v.mean.outputTokens)}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Latency</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>{secs(v.mean.latencyMs)}</td>
                ))}
              </tr>
              <tr>
                <th>Attempts</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>{num(v.mean.attempts)}</td>
                ))}
              </tr>
              <tr>
                <th>Turns</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>{num(v.mean.turns)}</td>
                ))}
              </tr>
              <tr>
                <th>Questions</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>{num(v.mean.questions)}</td>
                ))}
              </tr>
              <tr>
                <th>Waited for Operator</th>
                {wf.versions.map((v) => (
                  <td key={v.version}>{secs(v.mean.waitedMs)}</td>
                ))}
              </tr>
              {stepIds.flatMap((id) => [
                <tr key={id}>
                  <th>Step {id}: cost</th>
                  {wf.versions.map((v) => (
                    <td key={v.version}>{v.steps[id] ? cost(v.steps[id]) : "-"}</td>
                  ))}
                </tr>,
                ...[...new Set(wf.versions.flatMap((v) => Object.keys(v.steps[id]?.scores ?? {})))].map((evalId) => (
                  <tr key={`${id}/${evalId}`}>
                    <th>
                      Step {id}: {evalId} score
                    </th>
                    {wf.versions.map((v) => (
                      <td key={v.version}>{v.steps[id]?.scores[evalId]?.toFixed(2) ?? "-"}</td>
                    ))}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        );
      })}

      <h3>Approval Guards</h3>
      {data.guards.length === 0 ? (
        <p>No approval decisions yet.</p>
      ) : (
        <table aria-label="Approval Guard rejections">
          <thead>
            <tr>
              <th>Workflow</th>
              <th>Guard after Step</th>
              <th>Approved</th>
              <th>Rejected</th>
              <th>Rejection rate</th>
            </tr>
          </thead>
          <tbody>
            {data.guards.map((g) => (
              <tr key={`${g.workflowId}/${g.step}`}>
                <td>{g.workflowName}</td>
                <td>{g.step}</td>
                <td>{g.approved}</td>
                <td>{g.rejected}</td>
                <td>{Math.round(g.rejectionRate * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
