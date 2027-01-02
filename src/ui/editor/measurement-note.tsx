/**
 * In Builder mode, how the open Workflow last measured up and whether it has changed since: a note beside its name that
 * opens that Measurement's report in Benchmark mode.
 */
import { freshnessOf, latestOf, meanGradeOf } from "../benchmark-overview-model.js";
import { showInBenchmarkMode } from "../benchmark-view.js";
import { when } from "../format.js";
import { useMeasurements } from "../use-live-data.js";
import { UNVERIFIED_JUDGE, UnverifiedJudge } from "../unverified-judge.js";

export function MeasurementNote({
  workflowId,
  setupHash,
  dirty,
}: {
  workflowId: string;
  /** The hash of its Setup as its files are now, once known. */
  setupHash?: string;
  dirty: boolean;
}) {
  const latest = latestOf(useMeasurements(), workflowId);
  if (!latest) return null;
  const { fresh, label } = freshnessOf(latest, setupHash, dirty);
  return (
    <button
      type="button"
      className="status-pill measurement-note"
      data-fresh={fresh}
      aria-label={`Last measured on ${latest.benchmark}${latest.unverifiedJudge ? `, ${UNVERIFIED_JUDGE}` : ""}: open its report in Benchmark mode`}
      onClick={() => showInBenchmarkMode({ kind: "run", id: latest.id })}
    >
      {latest.benchmark}: {meanGradeOf(latest)} · {when(latest.startedAt)}
      {latest.unverifiedJudge && (
        <span>
          {" "}
          · <UnverifiedJudge />
        </span>
      )}
      {label && <span> · {label}</span>}
    </button>
  );
}
