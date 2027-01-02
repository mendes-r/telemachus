/** One Comparison: its Verdict and figures, or, with Show Workflows on, the two Setups it set side by side. */
import { useState } from "react";
import type { ResultRef, StoredComparison } from "../engine/index.js";
import type { Viewport } from "@xyflow/react";
import { api } from "./api.js";
import { comparisonHighlights, comparisonTitle, unverifiedSides } from "./benchmark-bands-model.js";
import { Figures, Headline } from "./benchmark-report.js";
import { headlineOf, type Verdicted } from "./benchmark-report-model.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import { when } from "./format.js";
import { useFetched } from "./use-fetched.js";
import { UnverifiedJudge } from "./unverified-judge.js";

/** The Comparison as the report model reads it: its verdict, Margin and Guardrails. */
const asRecord = (c: StoredComparison): Verdicted => ({
  comparison: c.comparison,
  margin: c.margin,
  ...(c.guardrails ? { guardrails: c.guardrails } : {}),
});

const REASONS = {
  "case-changed": "the Benchmark Case changed between the two",
  "grader-changed": "its Grader changed between the two",
  "only-baseline": "only the baseline measured it",
  "only-candidate": "only the candidate measured it",
} as const;

const sideName = (ref: ResultRef) => `${ref.workflowId} at ${ref.version ? ref.version.slice(0, 7) : "draft"}`;

function Split({ comparison }: { comparison: StoredComparison }) {
  const [view, setView] = useState<Viewport>();
  // A Comparison pairs two Measurements of one Setup each.
  const of = (side: "baseline" | "candidate") => api.measurements.setupWorkflow(comparison[side].id);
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
  const unverified = unverifiedSides(comparison);
  return (
    <article
      className={`benchmark-report${showing ? " splitting" : ""}`}
      aria-label={`Comparison of ${comparison.benchmark}`}
    >
      <h2>{comparisonTitle(comparison)}</h2>
      {unverified.length > 0 && (
        <p>
          <UnverifiedJudge />: the judge that graded the {unverified.join(" and the ")} was not calibrated, so read the
          verdict with that in mind.
        </p>
      )}
      <p>
        Compared {when(comparison.createdAt)}. Margin: {Math.round(comparison.margin * 100)} pairs out of 100.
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
          <Headline run={run} />
          {comparison.tooFewPairs && <p role="status">Too few Benchmark Cases could be paired for any verdict.</p>}
          <Figures run={run} />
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
