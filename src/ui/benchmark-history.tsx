/** The Benchmark Runs band: history, newest first, each with its verdict. */
import type { BenchmarkRunRecord } from "../engine/index.js";
import { chipOf } from "./benchmark-report-model.js";
import { when } from "./format.js";

export function BenchmarkHistory({
  runs,
  openId,
  onOpen,
}: {
  runs: BenchmarkRunRecord[];
  openId?: string;
  onOpen(id: string): void;
}) {
  return (
    <section aria-label="Benchmark Run history">
      {runs.length === 0 && (
        <p className="field-note" role="status">
          No Benchmark Runs of this Workflow yet.
        </p>
      )}
      <ul className="run-history">
        {runs.map((run) => {
          const chip = chipOf(run);
          return (
            <li key={run.id}>
              <div className="run-history-row">
                <button
                  type="button"
                  className="run-history-open"
                  aria-current={run.id === openId}
                  onClick={() => onOpen(run.id)}
                >
                  <strong>
                    {run.benchmark}
                    {!run.measured?.version && run.measured && <small className="draft-tag"> draft</small>}
                  </strong>
                  <small>
                    {when(run.startedAt)} ·{" "}
                    <span className="run-status" data-status={chip.status}>
                      {chip.label}
                    </span>
                  </small>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
