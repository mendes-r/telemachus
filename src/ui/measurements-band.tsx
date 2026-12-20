/**
 * The Measurements band: the open Workflow's Measurements, newest first, each joined to the one before it by the
 * verdict of their Comparison, or by a way to make one. Below, the Workflow's other Comparisons.
 */
import { useState } from "react";
import type { MeasurementRecord, StoredComparison } from "../engine/index.js";
import { comparisonTitle, runLabel, runTimeline } from "./benchmark-bands-model.js";
import { figuresLine, meanGradeOf } from "./benchmark-overview-model.js";
import { chipOf, VERDICT_LABELS } from "./benchmark-report-model.js";
import { when } from "./format.js";
import { failureOf } from "./model-profile-refusal.js";

function Verdict({ comparison }: { comparison: StoredComparison }) {
  const { verdict } = comparison.comparison;
  return (
    <span className="run-status" data-status={verdict}>
      {VERDICT_LABELS[verdict]}
    </span>
  );
}

/** Delete, which asks first, naming the Comparisons that go with the Measurement. Unavailable while it measures. */
function DeleteMeasurement({
  run,
  using,
  onDelete,
}: {
  run: MeasurementRecord;
  /** The Comparisons that have it as baseline or candidate. */
  using: readonly StoredComparison[];
  onDelete(id: string): Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming)
    return (
      <>
        <button
          type="button"
          className="quiet-danger timeline-delete"
          aria-label={`Delete Measurement ${runLabel(run)}`}
          disabled={run.status === "running"}
          title={run.status === "running" ? "Stop it before deleting it" : undefined}
          onClick={() => setConfirming(true)}
        >
          Delete
        </button>
        {error && (
          <span className="field-note" role="alert">
            {error}
          </span>
        )}
      </>
    );
  return (
    <span
      role="group"
      aria-label="Confirm delete"
      className="confirm-delete timeline-confirm"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        setConfirming(false);
      }}
    >
      <span>
        Delete the Measurement {runLabel(run)}?{" "}
        {using.length === 0
          ? "No Comparison uses it."
          : `${using.length === 1 ? "A Comparison uses it" : `${using.length} Comparisons use it`}, as baseline or candidate, and ${using.length === 1 ? "is" : "are"} deleted with it: ${using.map(comparisonTitle).join("; ")}.`}
      </span>
      <button
        type="button"
        className="danger"
        onClick={() =>
          void onDelete(run.id).catch((e) => {
            setConfirming(false);
            setError(failureOf(e).message);
          })
        }
      >
        Delete
      </button>
      <button type="button" autoFocus onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </span>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Delete all Measurements, which asks first with the counts. Unavailable while one measures. */
function DeleteAll({
  workflowName,
  runs,
  comparisons,
  onDeleteAll,
}: {
  workflowName: string;
  runs: readonly MeasurementRecord[];
  /** The Comparisons that use any of them. */
  comparisons: number;
  onDeleteAll(): Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const measuring = runs.some((r) => r.status === "running");
  if (!confirming)
    return (
      <p>
        <button
          type="button"
          className="quiet-danger"
          disabled={measuring}
          title={measuring ? "Stop the Measurement that is measuring first" : undefined}
          onClick={() => setConfirming(true)}
        >
          Delete all Measurements
        </button>
        {error && (
          <span className="field-note" role="alert">
            {error}
          </span>
        )}
      </p>
    );
  return (
    <p
      role="group"
      aria-label="Confirm delete all"
      className="confirm-delete"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        setConfirming(false);
      }}
    >
      <span>
        Delete {plural(runs.length, "Measurement", "Measurements")} and{" "}
        {plural(comparisons, "Comparison", "Comparisons")} of {workflowName}? Its Benchmark Cases are kept.
      </span>
      <button
        type="button"
        className="danger"
        onClick={() =>
          void onDeleteAll().catch((e) => {
            setConfirming(false);
            setError(failureOf(e).message);
          })
        }
      >
        Delete
      </button>
      <button type="button" autoFocus onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </p>
  );
}

export function MeasurementsBand({
  runs,
  comparisons,
  workflowId,
  workflowName,
  freshness,
  wide,
  onOpenRun,
  onOpenComparison,
  onCompare,
  onDelete,
  onDeleteAll,
}: {
  runs: readonly MeasurementRecord[];
  comparisons: readonly StoredComparison[];
  workflowId: string | null;
  /** The open Workflow's name, for the confirmation. */
  workflowName: string;
  /** Whether the Workflow has changed since it was last measured, in words. */
  freshness: { fresh: string; label: string };
  /** The band takes the full width: each Measurement with its figures. */
  wide: boolean;
  onOpenRun(id: string): void;
  onOpenComparison(id: string): void;
  /** Opens the Compare sheet, with these Measurements preselected. */
  onCompare(ids?: string[]): void;
  /** Deletes a finished Measurement, and the Comparisons that use it. */
  onDelete(id: string): Promise<void>;
  /** Deletes every Measurement of the open Workflow, and the Comparisons that use them. */
  onDeleteAll(): Promise<void>;
}) {
  const { rows, others } = runTimeline(runs, comparisons, workflowId);
  const ids = new Set(rows.map((r) => r.run.id));
  return (
    <section className="measurements" aria-label="Measurement history">
      {rows.length > 0 && freshness.label && (
        <p className="field-note">
          <span className="freshness" data-fresh={freshness.fresh}>
            {freshness.label}
          </span>
        </p>
      )}
      {rows.length === 0 && (
        <p className="field-note" role="status">
          No Measurements of this Workflow yet. Press Measure, beside the Workflow&apos;s name, to make one.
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
              <DeleteMeasurement
                run={run}
                using={comparisons.filter((c) => c.baseline.id === run.id || c.candidate.id === run.id)}
                onDelete={onDelete}
              />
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
      {rows.length > 0 && (
        <DeleteAll
          workflowName={workflowName}
          runs={rows.map((r) => r.run)}
          comparisons={comparisons.filter((c) => ids.has(c.baseline.id) || ids.has(c.candidate.id)).length}
          onDeleteAll={() => onDeleteAll()}
        />
      )}
    </section>
  );
}
