/** One Benchmark Run: its verdict, how far it has got, and each Trial. */
import { useState } from "react";
import type { BenchmarkRunRecord, TrialRecord } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { headlineOf, notesOf, pauseOf, progressOf } from "./benchmark-report-model.js";
import { when } from "./format.js";
import { short } from "./new-benchmark-run.js";

const SIDE_NAMES = { baseline: "Baseline", candidate: "Candidate" } as const;

function Headline({ run }: { run: BenchmarkRunRecord }) {
  const headline = headlineOf(run);
  if (!headline) return null;
  const { verdict, label, detail, baseline, candidate, difference, interval } = headline;
  return (
    <section aria-label="Verdict">
      <p className="verdict run-status" data-status={verdict}>
        {label}
      </p>
      <p>{detail}</p>
      {difference && (
        <dl className="perf-figures large">
          <div>
            <dt>Baseline mean grade</dt>
            <dd>{baseline}</dd>
          </div>
          <div>
            <dt>Candidate mean grade</dt>
            <dd>{candidate}</dd>
          </div>
          <div>
            <dt>Paired difference</dt>
            <dd>{difference}</dd>
          </div>
        </dl>
      )}
      {interval && <p>{interval}</p>}
    </section>
  );
}

function TrialRow({ trial, onOpenRun }: { trial: TrialRecord; onOpenRun(id: string): void }) {
  return (
    <tr>
      <td>{trial.case}</td>
      <td>{trial.number}</td>
      <td>{SIDE_NAMES[trial.side]}</td>
      <td>
        {trial.status === "graded" ? trial.grade : trial.status === "not-run" ? "not run" : trial.status}
        {trial.error && <p>{trial.error}</p>}
        {trial.interrupted?.map((cut, i) => (
          <p key={i}>Infrastructure retry after a subscription limit: {cut.error}</p>
        ))}
        {trial.retried && <p>Run again after an infrastructure failure: {trial.retried.error}</p>}
        {trial.graderOutput && (
          <details>
            <summary>Grader output</summary>
            <pre>{trial.graderOutput}</pre>
          </details>
        )}
      </td>
      <td>
        {trial.runId && (
          <button type="button" onClick={() => onOpenRun(trial.runId!)}>
            Open in Run view
          </button>
        )}
      </td>
    </tr>
  );
}

/** Ends a running Benchmark Run early. */
function Stop({ run }: { run: BenchmarkRunRecord }) {
  const [failure, setFailure] = useState<string | null>(null);
  if (run.status !== "running") return null;
  if (run.stopped) return <p>Stopping: the running Trials will finish first.</p>;
  return (
    <p>
      <button
        type="button"
        onClick={() => void api.benchmarkRuns.stop(run.id).catch((e) => setFailure(errorMessage(e)))}
      >
        Stop
      </button>
      {failure && <span role="alert"> {failure}</span>}
    </p>
  );
}

export function BenchmarkReport({ run, onOpenRun }: { run: BenchmarkRunRecord; onOpenRun(id: string): void }) {
  return (
    <article className="benchmark-report" aria-label={`Benchmark Run of ${run.benchmark}`}>
      <h2>
        {run.benchmark} · {when(run.startedAt)} · {run.status}
      </h2>
      <p role="status">{progressOf(run)}</p>
      {pauseOf(run) && <p role="status">{pauseOf(run)}</p>}
      {run.budget !== undefined && (
        <p>
          Spent ${(run.spentUsd ?? 0).toFixed(2)} of the ${run.budget.toFixed(2)} budget.
        </p>
      )}
      <Stop run={run} />
      {run.error && <p role="alert">{run.error}</p>}
      <Headline run={run} />
      <p>
        Baseline <code>{run.baseline.workflowId}</code> at <code>{short(run.baseline.version)}</code>, candidate{" "}
        <code>{run.candidate.workflowId}</code> at <code>{short(run.candidate.version)}</code>. K = {run.k}, margin{" "}
        {Number((run.margin * 100).toFixed(1))} points, {run.concurrency} at once.
      </p>
      <ul aria-label="Validity notes">
        {notesOf(run).map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      <table>
        <thead>
          <tr>
            <th>Benchmark Case</th>
            <th>Trial</th>
            <th>Side</th>
            <th>Grade</th>
            <th>Run</th>
          </tr>
        </thead>
        <tbody>
          {run.trials.map((trial) => (
            <TrialRow key={`${trial.case} ${trial.side} ${trial.number}`} trial={trial} onOpenRun={onOpenRun} />
          ))}
        </tbody>
      </table>
    </article>
  );
}
