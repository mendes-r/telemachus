/**
 * The Benchmark Runs band: the open Workflow's Benchmark Runs, newest first, each joined to the one before it by the
 * verdict of their Comparison, or by a way to make one. Below, the Workflow's other Comparisons.
 */
import type { BenchmarkRunRecord, StoredComparison } from "../engine/index.js";
import { comparisonTitle, runLabel, runTimeline } from "./benchmark-bands-model.js";
import { figuresLine, meanGradeOf } from "./benchmark-overview-model.js";
import { chipOf, VERDICT_LABELS } from "./benchmark-report-model.js";
import { when } from "./format.js";

function Verdict({ comparison }: { comparison: StoredComparison }) {
  const { verdict } = comparison.comparison;
  return (
    <span className="run-status" data-status={verdict}>
      {VERDICT_LABELS[verdict]}
    </span>
  );
}

export function BenchmarkRunsBand({
  runs,
  comparisons,
  workflowId,
  freshness,
  wide,
  onOpenRun,
  onOpenComparison,
  onCompare,
}: {
  runs: readonly BenchmarkRunRecord[];
  comparisons: readonly StoredComparison[];
  workflowId: string | null;
  /** Whether the Workflow has changed since it was last measured, in words. */
  freshness: { fresh: string; label: string };
  /** The band takes the full width: each Benchmark Run with its figures. */
  wide: boolean;
  onOpenRun(id: string): void;
  onOpenComparison(id: string): void;
  /** Opens the Compare sheet, with these Benchmark Runs preselected. */
  onCompare(ids?: string[]): void;
}) {
  const { rows, others } = runTimeline(runs, comparisons, workflowId);
  return (
    <section className="benchmark-runs" aria-label="Benchmark Run history">
      {rows.length > 0 && freshness.label && (
        <p className="field-note">
          <span className="freshness" data-fresh={freshness.fresh}>
            {freshness.label}
          </span>
        </p>
      )}
      {rows.length === 0 && (
        <p className="field-note" role="status">
          No Benchmark Runs of this Workflow yet. Press Measure, beside the Workflow&apos;s name, to make one.
        </p>
      )}
      <ol className="run-timeline">
        {rows.map(({ run, next }) => {
          const chip = chipOf(run);
          const label = runLabel(run);
          return (
            <li key={run.id}>
              <button type="button" className="timeline-run" onClick={() => onOpenRun(run.id)}>
                <span className="timeline-grade">{meanGradeOf(run)}</span>
                <span>
                  <strong>{label}</strong>
                  <small>
                    {when(run.startedAt)}
                    {(run.status !== "finished" || run.unconfined) && (
                      <>
                        {" · "}
                        <span className="run-status" data-status={chip.status}>
                          {chip.label}
                        </span>
                      </>
                    )}
                    {wide && ` · ${figuresLine(run)}`}
                  </small>
                </span>
              </button>
              {next && (next.comparison || next.comparable) && (
                <p className="timeline-between">
                  {next.comparison ? (
                    <button type="button" className="link" onClick={() => onOpenComparison(next.comparison!.id)}>
                      <Verdict comparison={next.comparison} /> than {runLabel(next.older)}
                    </button>
                  ) : (
                    <button type="button" className="link quiet" onClick={() => onCompare([next.older.id, run.id])}>
                      Compare with {runLabel(next.older)}
                    </button>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {others.length > 0 && (
        <section aria-label="Comparisons">
          <h3>Other Comparisons</h3>
          <ul className="band-list">
            {others.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onOpenComparison(c.id)}>
                  <strong>{comparisonTitle(c)}</strong>
                  <small>
                    <Verdict comparison={c} /> · {when(c.createdAt)}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {rows.length > 0 && (
        <p>
          <button type="button" className="link" onClick={() => onCompare()}>
            Compare…
          </button>
        </p>
      )}
    </section>
  );
}
