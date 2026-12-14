/** One Benchmark Run: its verdict, how far it has got, and each Trial. */
import type { BenchmarkRunRecord, TrialRecord } from "../engine/index.js";
import { headlineOf, notesOf, progressOf } from "./benchmark-report-model.js";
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
        {trial.status === "graded" ? trial.grade : trial.status}
        {trial.error && <p>{trial.error}</p>}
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

export function BenchmarkReport({ run, onOpenRun }: { run: BenchmarkRunRecord; onOpenRun(id: string): void }) {
  return (
    <article className="benchmark-report" aria-label={`Benchmark Run of ${run.benchmark}`}>
      <h2>
        {run.benchmark} · {when(run.startedAt)} · {run.status}
      </h2>
      <p role="status">{progressOf(run)}</p>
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
