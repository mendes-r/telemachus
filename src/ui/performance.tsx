import { useState } from "react";
import type {
  Measure,
  RunPerformance,
  StepPerformance,
  VersionPerformance,
  WorkflowPerformance,
} from "../engine/index.js";
import { compact, cost, duration, num, when } from "./format.js";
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

/** Named figures, side by side and wrapping: the name small above the value. */
function Figures({ figures }: { figures: [string, string | number][] }) {
  return (
    <dl className="perf-figures">
      {figures.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const headline = (m: Measure): [string, string][] => [
  ["Cost", cost(m)],
  ["Time", duration(m.latencyMs)],
  ["Tokens", `${compact(m.inputTokens)} in · ${compact(m.outputTokens)} out`],
];

/** The figures one only looks for when something stands out. */
const detail = (m: Measure): [string, string | number][] => [
  ["Turns", num(m.turns)],
  ["Attempts", num(m.attempts)],
  ...(m.questions ? ([["Questions", num(m.questions)]] as [string, string][]) : []),
  ...(m.waitedMs ? ([["Waited for you", duration(m.waitedMs)]] as [string, string][]) : []),
];

function RunCard({ run }: { run: RunPerformance }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="perf-card">
      <div className="perf-card-head">
        <strong>{run.workflowName}</strong>
        <span className="perf-status" data-status={run.status}>
          {run.status}
        </span>
      </div>
      <small>
        {when(run.startedAt)} · {run.draft ? "Draft" : (run.workflowVersion ?? "-").slice(0, 7)}
      </small>
      <Figures figures={headline(run.total)} />
      <div className="perf-card-actions">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide Steps" : "Steps"}
        </button>
        <TraceLink href={run.traceUrl} />
      </div>
      {open && (
        <ul className="perf-steps" aria-label={`Steps of Run ${run.runId}`}>
          {Object.entries(run.steps).map(([id, s]) => (
            <li key={id}>
              <strong>{id}</strong> <TraceLink href={s.traceUrl} />
              <Figures
                figures={[
                  ...headline(s),
                  ...detail(s),
                  ...(s.scores.length ? ([["Eval score", mean(s.scores)]] as [string, string][]) : []),
                ]}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** One Workflow's Versions side by side, newest first: the comparison is the point, so it stays a table. */
function Versions({ workflow }: { workflow: WorkflowPerformance }) {
  const { versions } = workflow;
  const stepIds = [...new Set(versions.flatMap((v) => Object.keys(v.steps)))];
  const rows: [string, (v: VersionPerformance) => string][] = [
    ["Cost", (v) => cost(v.mean)],
    ["Time", (v) => duration(v.mean.latencyMs)],
    ["Tokens in", (v) => compact(v.mean.inputTokens)],
    ["Tokens out", (v) => compact(v.mean.outputTokens)],
    ["Turns", (v) => num(v.mean.turns)],
    ["Attempts", (v) => num(v.mean.attempts)],
    ["Questions", (v) => num(v.mean.questions)],
    ["Waited for you", (v) => duration(v.mean.waitedMs)],
    ...stepIds.flatMap((id): [string, (v: VersionPerformance) => string][] => [
      [`${id}: cost`, (v) => (v.steps[id] ? cost(v.steps[id]) : "-")],
      ...[...new Set(versions.flatMap((v) => Object.keys(v.steps[id]?.scores ?? {})))].map(
        (evalId): [string, (v: VersionPerformance) => string] => [
          `${id}: ${evalId} score`,
          (v) => v.steps[id]?.scores[evalId]?.toFixed(2) ?? "-",
        ],
      ),
    ]),
  ];
  return (
    <div className="perf-scroll">
      <table aria-label={`Versions of ${workflow.workflowName}`}>
        <caption>{workflow.workflowName}</caption>
        <thead>
          <tr>
            <td />
            {versions.map((v) => (
              <th key={v.version}>
                <code>{v.version.slice(0, 7)}</code>
                <small>
                  {v.runCount} {v.runCount === 1 ? "Run" : "Runs"}
                </small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {versions.map((v) => (
                <td key={v.version}>{value(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Run mode's Performance band. Reads only /api/performance, which reads only the Run store. */
export function PerformanceScreen() {
  // Fetched again whenever a Run changes: the figures come only from the Run store.
  const data = usePerformance();
  if (!data) return <p>Loading performance...</p>;
  return (
    <div className="performance">
      <h3>Runs</h3>
      {data.runs.length === 0 ? (
        <p>No Runs yet.</p>
      ) : (
        <ul className="perf-runs" aria-label="Run performance">
          {data.runs.map((r) => (
            <RunCard key={r.runId} run={r} />
          ))}
        </ul>
      )}

      <h3>Workflow Versions</h3>
      <p>
        <small>Average per succeeded Run. Draft Runs are left out.</small>
      </p>
      {data.workflows.length === 0 && <p>No committed Workflow Versions have run yet.</p>}
      {data.workflows.map((wf) => (
        <Versions key={wf.workflowId} workflow={wf} />
      ))}

      <h3>Approval Guards</h3>
      {data.guards.length === 0 ? (
        <p>No approval decisions yet.</p>
      ) : (
        <ul className="perf-runs" aria-label="Approval Guard rejections">
          {data.guards.map((g) => (
            <li className="perf-card" key={`${g.workflowId}/${g.step}`}>
              <strong>{g.workflowName}</strong>
              <small>after Step {g.step}</small>
              <Figures
                figures={[
                  ["Approved", g.approved],
                  ["Rejected", g.rejected],
                  ["Rejection rate", `${Math.round(g.rejectionRate * 100)}%`],
                ]}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
