/** One Benchmark Run: its verdict, how far it has got, and each Trial. */
import { useState } from "react";
import type { BenchmarkRunRecord, Calibration, TrialRecord } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import {
  guardrailsOf,
  headlineOf,
  judgementsOf,
  judgingOf,
  marginOf,
  notesOf,
  panelGradeOf,
  pauseOf,
  progressOf,
  reliabilityOf,
  short,
  SIDE_NAMES,
  splitsOf,
  stripsOf,
  trialsPerCase,
} from "./benchmark-report-model.js";
import { attentionOf, summaryLine } from "./benchmark-overview-model.js";
import { saturatedNote, suspectNote } from "../engine/validity-notes.js";
import { CalibrationSummary, LabelTrial } from "./calibration.js";
import { when } from "./format.js";
import { useFetched } from "./use-fetched.js";

export function Headline({ run }: { run: BenchmarkRunRecord }) {
  const headline = headlineOf(run);
  if (!headline) return null;
  const { verdict, label, detail, figures, notes } = headline;
  return (
    <section aria-label="Verdict">
      <p className="verdict run-status" data-status={verdict}>
        {label}
      </p>
      <p>{detail}</p>
      {figures.length > 0 && (
        <dl className="perf-figures large">
          {figures.map(({ name, value }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {notes.length > 0 && (
        <details>
          <summary>How it was worked out</summary>
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </details>
      )}
    </section>
  );
}

/** Reliability and Guardrails: what the verdict already says in words, with the figures behind it. */
export function Figures({ run }: { run: BenchmarkRunRecord }) {
  const { rows, notes } = guardrailsOf(run);
  if (reliabilityOf(run).length === 0 && rows.length === 0 && notes.length === 0) return null;
  return (
    <details>
      <summary>Reliability and Guardrails</summary>
      <Reliability run={run} />
      <Guardrails run={run} />
    </details>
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
            {strip.suspect && <small className="strip-suspect"> suspect</small>}
            {strip.mean && <small> {strip.mean}</small>}
          </h3>
          {strip.sides.map((side) => (
            <div key={side.name} className="strip-side">
              {strip.sides.length > 1 && <span>{side.name}</span>}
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

function TrialRow({
  runId,
  trial,
  calibration,
  onOpenRun,
}: {
  runId: string;
  trial: TrialRecord;
  calibration?: Calibration;
  onOpenRun(id: string): void;
}) {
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
        {trial.diffError && <p>Its changes could not be kept: {trial.diffError}</p>}
        {panelGradeOf(trial) && <p>{panelGradeOf(trial)}</p>}
        {judgementsOf(trial).map(({ said, reasoning }) => (
          <p key={said} className="judgement">
            {said}
            {reasoning && <small>{reasoning}</small>}
          </p>
        ))}
        {trial.judgements && <LabelTrial runId={runId} trial={trial} calibration={calibration} />}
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

/** The Trials a Judge Panel split on, ready to label: its members' reasoning is under Every Trial. */
function Splits({ run, calibration }: { run: BenchmarkRunRecord; calibration?: Calibration }) {
  const splits = splitsOf(run);
  if (!splits) return null;
  return (
    <section aria-label="Panel splits">
      <h3>Trials the panel split on</h3>
      {splits.length === 0 ? (
        <p>None so far.</p>
      ) : (
        <ul>
          {splits.map(({ trial, name, votes }) => (
            <li key={name}>
              <p>
                {name}
                <small> {votes}</small>
              </p>
              <LabelTrial runId={run.id} trial={trial} calibration={calibration} />
            </li>
          ))}
        </ul>
      )}
    </section>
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

/** What to read before the figures, said in the report's own words above them. */
function Attention({ run }: { run: BenchmarkRunRecord }) {
  const lines = attentionOf(run);
  if (lines.length === 0 || run.status === "running") return null;
  return (
    <section className="callout" aria-label="Read this first">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </section>
  );
}

/**
 * What to have in mind reading the verdict, except what `Attention` says already: folded away while the Benchmark Run
 * is going, since they are provisional.
 */
function ValidityNotes({ run }: { run: BenchmarkRunRecord }) {
  const shown = run.status === "running" ? [] : [...suspectNote(run), ...saturatedNote(run)];
  const notes = notesOf(run).filter((note) => !shown.includes(note));
  if (notes.length === 0) return null;
  return (
    <details key={String(run.status === "running")} open={run.status !== "running"}>
      <summary>Validity notes ({notes.length})</summary>
      <ul aria-label="Validity notes">
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </details>
  );
}

/** What was measured, in words: the Workflow, as committed or with changes that were not. */
function measuredText(run: BenchmarkRunRecord): string {
  const side = run.measured;
  if (!side) return "";
  const as = side.version
    ? `as committed at ${short(side.version)}`
    : "with changes that were not committed, so it is a draft";
  return `Measured ${side.workflowId} ${as}. ${trialsPerCase(run)}, ${run.concurrency} at a time.`;
}

export function BenchmarkReport({
  run,
  onOpenRun,
  onCompare,
}: {
  run: BenchmarkRunRecord;
  onOpenRun(id: string): void;
  /** Compares it with the Benchmark Run of the same Workflow and Benchmark before it, when there is one. */
  onCompare?(): void;
}) {
  // As the Benchmark's labels stand now, which may be further than the Benchmark Run had them.
  const calibration = useFetched<Calibration | undefined>(run.judges ? run.benchmark : "", () =>
    run.judges ? api.benchmarks.calibration(run.benchmark) : Promise.resolve(undefined),
  );
  const finished = run.status === "finished";
  return (
    <article className="benchmark-report" aria-label={`Benchmark Run of ${run.benchmark}`}>
      <header>
        <h2>{run.benchmark}</h2>
        <p role="status" className="field-note">
          <strong className="run-status" data-status={run.status}>
            {run.status}
          </strong>
          {run.unconfined && " · unconfined"}
          {" · "}
          {when(run.startedAt)}
          {" · "}
          {progressOf(run)}
        </p>
        {run.measured && <p className="report-summary">{summaryLine(run)}</p>}
        {onCompare && finished && (
          <p className="page-actions">
            <button type="button" className="primary" onClick={onCompare}>
              Compare with previous
            </button>
          </p>
        )}
      </header>
      {pauseOf(run) && <p role="status">{pauseOf(run)}</p>}
      {run.budget !== undefined && (
        <p>
          Budget: ${(run.spentUsd ?? 0).toFixed(2)} of ${run.budget.toFixed(2)} spent.
        </p>
      )}
      <Stop run={run} />
      {run.error && <p role="alert">{run.error}</p>}
      <Headline run={run} />
      {run.baseline && run.candidate ? (
        <p>
          Baseline <code>{run.baseline.workflowId}</code> at <code>{short(run.baseline.version)}</code>, candidate{" "}
          <code>{run.candidate.workflowId}</code> at <code>{short(run.candidate.version)}</code>. {trialsPerCase(run)},{" "}
          {marginOf(run)}, {run.concurrency} at a time.
        </p>
      ) : (
        <p className="field-note">{measuredText(run)}</p>
      )}
      <Attention run={run} />
      {judgingOf(run) && <p>{judgingOf(run)}</p>}
      {run.judges && <CalibrationSummary calibration={calibration.value} error={calibration.error} />}
      <Splits run={run} calibration={calibration.value} />
      <Figures run={run} />
      <Strips run={run} onOpenRun={onOpenRun} />
      <ValidityNotes run={run} />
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
              <TrialRow
                key={`${trial.case} ${trial.side} ${trial.number}`}
                runId={run.id}
                trial={trial}
                calibration={calibration.value}
                onOpenRun={onOpenRun}
              />
            ))}
          </tbody>
        </table>
      </details>
    </article>
  );
}
