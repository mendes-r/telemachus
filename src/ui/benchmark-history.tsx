/** The Benchmark Runs band: history, newest first, each with its verdict. */
import { useState } from "react";
import type { BenchmarkRunRecord } from "../engine/index.js";
import { summaryOf } from "./benchmark-overview-model.js";
import { chipOf, short } from "./benchmark-report-model.js";
import { when } from "./format.js";

export function BenchmarkHistory({
  runs,
  openId,
  onOpen,
  onCompare,
}: {
  runs: BenchmarkRunRecord[];
  openId?: string;
  onOpen(id: string): void;
  /** Two ticked Benchmark Runs are to be compared. */
  onCompare?(ids: [string, string]): void;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const pair = ticked.filter((id) => runs.some((r) => r.id === id));
  return (
    <section aria-label="Benchmark Run history">
      {runs.length === 0 && (
        <p className="field-note" role="status">
          No Benchmark Runs of this Workflow yet. Press Measure to make one.
        </p>
      )}
      {onCompare && runs.length >= 2 && (
        <p>
          <button
            type="button"
            disabled={pair.length !== 2}
            title={pair.length === 2 ? undefined : "Tick two Benchmark Runs to compare them."}
            onClick={() => onCompare([pair[0]!, pair[1]!])}
          >
            Compare ticked Runs
          </button>
        </p>
      )}
      <ul className="run-history">
        {runs.map((run) => {
          const chip = chipOf(run);
          const { meanGrade } = summaryOf(run);
          return (
            <li key={run.id}>
              <div className="run-history-row">
                {onCompare && (
                  <input
                    type="checkbox"
                    aria-label={`Tick ${run.benchmark} ${when(run.startedAt)} to compare`}
                    checked={pair.includes(run.id)}
                    onChange={(e) =>
                      setTicked((was) =>
                        e.target.checked ? [...was, run.id].slice(-2) : was.filter((i) => i !== run.id),
                      )
                    }
                  />
                )}
                <button
                  type="button"
                  className="run-history-open"
                  aria-current={run.id === openId}
                  onClick={() => onOpen(run.id)}
                >
                  <strong>
                    {run.benchmark}
                    {!run.measured?.version && run.measured && <small className="draft-tag"> draft</small>}
                    {run.measured?.commit && <small className="draft-tag"> at {short(run.measured.commit)}</small>}
                  </strong>
                  <small>
                    {when(run.startedAt)} ·{" "}
                    <span className="run-status" data-status={chip.status}>
                      {chip.label}
                    </span>
                    {meanGrade !== undefined && ` · ${Math.round(meanGrade * 100)}% mean grade`}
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
