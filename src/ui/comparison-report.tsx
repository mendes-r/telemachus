/** One Comparison: its Verdict and figures, or, with Show Workflows on, the two Setups it set side by side. */
import { useState } from "react";
import type { BenchmarkRunRecord, ResultRef, StoredComparison } from "../engine/index.js";
import type { Viewport } from "@xyflow/react";
import { api } from "./api.js";
import { comparisonHighlights, comparisonTitle } from "./benchmark-bands-model.js";
import { guardrailsOf, headlineOf, reliabilityOf } from "./benchmark-report-model.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import { when } from "./format.js";
import { useFetched } from "./use-fetched.js";

/** The Comparison as the record the report model reads: it needs only the verdict, margin and Guardrails. */
const asRecord = (c: StoredComparison) =>
  ({
    id: c.id,
    benchmark: c.benchmark,
    comparison: c.comparison,
    margin: c.margin,
    verdictBy: "wins",
    guardrails: c.guardrails,
    trials: [],
  }) as unknown as BenchmarkRunRecord;

const REASONS = {
  "case-changed": "the Benchmark Case changed between the two",
  "grader-changed": "its Grader changed between the two",
  "only-baseline": "only the baseline measured it",
  "only-candidate": "only the candidate measured it",
} as const;

const sideName = (ref: ResultRef) => `${ref.workflowId} at ${ref.version ? ref.version.slice(0, 7) : "draft"}`;

function Split({ comparison }: { comparison: StoredComparison }) {
  const [view, setView] = useState<Viewport>();
  // A legacy Comparison is one Benchmark Run with two Setups; a stored one pairs two Benchmark Runs of one Setup each.
  const of = (side: "baseline" | "candidate") =>
    comparison.legacy
      ? api.benchmarkRuns.setupWorkflow(comparison.id, side)
      : api.benchmarkRuns.setupWorkflow(comparison[side].id);
  const left = useFetched(`${comparison.id} baseline`, () => of("baseline"));
  const right = useFetched(`${comparison.id} candidate`, () => of("candidate"));
  const [a, b] = [left.value?.workflow, right.value?.workflow];
  const marked = a && b ? comparisonHighlights(comparison, a, b) : undefined;
  const pane = (name: string, ref: ResultRef, entry: typeof left, changed?: string[]) => (
    <figure aria-label={name}>
      <figcaption>
        {name}: {sideName(ref)}
      </figcaption>
      {entry.value?.workflow ? (
        <WorkflowCanvas
          key={ref.id}
          workflow={withLayout(entry.value.workflow, entry.value.workflow.layout)}
          readOnly
          changedSteps={changed}
          viewport={view}
          onViewportMove={setView}
        />
      ) : (
        <p className="field-note" role="status">
          {entry.error ?? (entry.value ? "Its Workflow can't be shown." : "Loading…")}
        </p>
      )}
    </figure>
  );
  return (
    <div className="comparison-split">
      {pane("Baseline", comparison.baseline, left, marked?.left)}
      {pane("Candidate", comparison.candidate, right, marked?.right)}
    </div>
  );
}

export function ComparisonReport({ comparison }: { comparison: StoredComparison }) {
  const [showing, setShowing] = useState(false);
  const run = asRecord(comparison);
  const headline = headlineOf(run);
  const { rows, notes } = guardrailsOf(run);
  const reliability = reliabilityOf(run);
  return (
    <article
      className={`benchmark-report${showing ? " splitting" : ""}`}
      aria-label={`Comparison of ${comparison.benchmark}`}
    >
      <h2>
        {comparisonTitle(comparison)}
        {comparison.legacy && " · legacy"}
      </h2>
      <p>
        Made {when(comparison.createdAt)}. Margin {Math.round(comparison.margin * 100)} pairs in 100.
      </p>
      <label>
        <input type="checkbox" checked={showing} onChange={(e) => setShowing(e.target.checked)} /> Show Workflows
      </label>
      {showing && headline && (
        <p className="verdict run-status" data-status={headline.verdict}>
          {headline.label}
        </p>
      )}
      {showing ? (
        <Split comparison={comparison} />
      ) : (
        <>
          {headline && (
            <section aria-label="Verdict">
              <p className="verdict run-status" data-status={headline.verdict}>
                {headline.label}
              </p>
              <p>{headline.detail}</p>
              {headline.figures.length > 0 && (
                <dl className="perf-figures large">
                  {headline.figures.map(({ name, value }) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {[...headline.notes, ...notes].map((note) => (
                <p key={note}>{note}</p>
              ))}
            </section>
          )}
          {comparison.tooFewPairs && <p role="status">Too few Benchmark Cases could be paired for any verdict.</p>}
          {reliability.length > 0 && (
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
                {reliability.map((row) => (
                  <tr key={row.name}>
                    <th scope="row">{row.name}</th>
                    <td>{row.baseline}</td>
                    <td>{row.candidate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {rows.length > 0 && (
            <table aria-label="Guardrails">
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
          {comparison.excluded.length > 0 && (
            <section aria-label="Excluded Benchmark Cases">
              <h3>Left out</h3>
              <ul>
                {comparison.excluded.map((e) => (
                  <li key={e.case}>
                    {e.case}: {REASONS[e.reason]}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </article>
  );
}
