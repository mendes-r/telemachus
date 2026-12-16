/** The Comparisons band: the Comparisons made, newest first, and the older two-sided Benchmark Runs. */
import type { BenchmarkRunRecord, StoredComparison } from "../engine/index.js";
import { comparisonTitle } from "./benchmark-bands-model.js";
import { chipOf, VERDICT_LABELS } from "./benchmark-report-model.js";
import { when } from "./format.js";

export function BenchmarkComparisons({
  comparisons,
  legacy,
  openId,
  onOpen,
}: {
  comparisons: StoredComparison[];
  /** Benchmark Runs recorded with two sides, which are Comparisons already. */
  legacy: BenchmarkRunRecord[];
  openId?: string;
  onOpen(id: string): void;
}) {
  return (
    <section aria-label="Comparisons">
      {comparisons.length + legacy.length === 0 && (
        <p className="field-note" role="status">
          No Comparisons yet. Compare two Benchmark Runs of a Benchmark.
        </p>
      )}
      <ul className="run-history">
        {comparisons.map((c) => (
          <li key={c.id}>
            <div className="run-history-row">
              <button
                type="button"
                className="run-history-open"
                aria-current={c.id === openId}
                onClick={() => onOpen(c.id)}
              >
                <strong>{comparisonTitle(c)}</strong>
                <small>
                  {when(c.createdAt)} ·{" "}
                  <span className="run-status" data-status={c.comparison.verdict}>
                    {VERDICT_LABELS[c.comparison.verdict]}
                  </span>
                </small>
              </button>
            </div>
          </li>
        ))}
        {legacy.map((run) => (
          <li key={run.id}>
            <div className="run-history-row">
              <button
                type="button"
                className="run-history-open"
                aria-current={run.id === openId}
                onClick={() => onOpen(run.id)}
              >
                <strong>
                  {run.benchmark}: {run.baseline?.workflowId} against {run.candidate?.workflowId}
                </strong>
                <small>
                  {when(run.startedAt)} ·{" "}
                  <span className="run-status" data-status={chipOf(run).status}>
                    {chipOf(run).label}
                  </span>
                </small>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
