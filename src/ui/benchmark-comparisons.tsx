/** The Comparisons band: the Comparisons made, newest first, and the older two-sided Benchmark Runs. */
import type { StoredComparison } from "../engine/index.js";
import { comparisonTitle } from "./benchmark-bands-model.js";
import { VERDICT_LABELS } from "./benchmark-report-model.js";
import { when } from "./format.js";

export function BenchmarkComparisons({
  comparisons,
  openId,
  onOpen,
}: {
  comparisons: StoredComparison[];
  openId?: string;
  onOpen(id: string): void;
}) {
  return (
    <section aria-label="Comparisons">
      {comparisons.length === 0 && (
        <p className="field-note" role="status">
          No Comparisons yet. Press Compare to set two Benchmark Runs of a Benchmark side by side.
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
                <strong>
                  {comparisonTitle(c)}
                  {c.legacy && <small className="draft-tag"> legacy</small>}
                </strong>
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
      </ul>
    </section>
  );
}
