/** One Benchmark Run: its verdict, how far it has got, and each Trial. */
import type { BenchmarkRunRecord, TrialRecord } from "../engine/index.js";
import {
  guardrailsOf,
  headlineOf,
  notesOf,
  progressOf,
  reliabilityOf,
  SIDE_NAMES,
  stripsOf,
} from "./benchmark-report-model.js";
import { when } from "./format.js";
import { short } from "./new-benchmark-run.js";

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

function Reliability({ run }: { run: BenchmarkRunRecord }) {
  const rows = reliabilityOf(run);
  if (rows.length === 0) return null;
  return (
    <table aria-label="Reliability">
      <caption>Reliability</caption>
      <thead>
        <tr>
          <th>Figure</th>
          <th>Baseline</th>
          <th>Candidate</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <th scope="row">{row.name}</th>
            <td>{row.baseline}</td>
            <td>{row.candidate}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Guardrails({ run }: { run: BenchmarkRunRecord }) {
  const { rows, notes } = guardrailsOf(run);
  if (rows.length === 0 && notes.length === 0) return null;
  return (
    <section aria-label="Guardrails">
      {rows.length > 0 && (
        <table>
          <caption>Guardrails, failed Trials included</caption>
          <thead>
            <tr>
              <th>Figure</th>
              <th>Baseline</th>
              <th>Candidate</th>
              <th>Paired difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{row.baseline}</td>
                <td>{row.candidate}</td>
                <td>
                  {row.difference}
                  {row.interval && <small>95% interval {row.interval}</small>}
                  {row.limit && <small>{row.limit}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </section>
  );
}

/** Each Benchmark Case's Trials, side under side, each opening in the Run view. */
function Strips({ run, onOpenRun }: { run: BenchmarkRunRecord; onOpenRun(id: string): void }) {
  return (
    <section aria-label="Benchmark Cases">
      {stripsOf(run).map((strip) => (
        <section key={strip.case} className="strip" aria-label={`Strip of ${strip.case}`}>
          <h3>
            {strip.case}
            {strip.suspect && <small> suspect</small>}
          </h3>
          {strip.sides.map((side) => (
            <div key={side.name} className="strip-side">
              <span>{side.name}</span>
              <ol>
                {side.trials.map((t) => (
                  <li key={t.number}>
                    <button
                      type="button"
                      data-tone={t.tone}
                      aria-label={t.name}
                      title={t.name}
                      disabled={!t.runId}
                      onClick={() => onOpenRun(t.runId!)}
                    >
                      {t.result}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </section>
      ))}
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
      <Reliability run={run} />
      <Guardrails run={run} />
      <Strips run={run} onOpenRun={onOpenRun} />
      <ul aria-label="Validity notes">
        {notesOf(run).map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      <details>
        <summary>Every Trial, with its Grader output</summary>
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
      </details>
    </article>
  );
}
