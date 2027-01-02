/**
 * The Measurements band: the open Workflow's Measurements, newest first, each joined to the one before it by the
 * verdict of their Comparison, or by a way to make one. Below, the Workflow's other Comparisons.
 */
import { useState, type KeyboardEvent } from "react";
import type { MeasurementRecord, StoredComparison } from "../engine/index.js";
import {
  comparisonTitle,
  measurementLabel,
  measurementRef,
  measurementTimeline,
  unverifiedSides,
} from "./benchmark-bands-model.js";
import { figuresLine, isComparable, meanGradeOf } from "./benchmark-overview-model.js";
import { chipOf, VERDICT_LABELS } from "./benchmark-report-model.js";
import { when } from "./format.js";
import { failureOf } from "./model-profile-refusal.js";
import { UnverifiedJudge } from "./unverified-judge.js";

function Verdict({ comparison }: { comparison: StoredComparison }) {
  const { verdict } = comparison.comparison;
  return (
    <>
      <span className="run-status" data-status={verdict}>
        {VERDICT_LABELS[verdict]}
      </span>
      {unverifiedSides(comparison).length > 0 && (
        <>
          {" ("}
          <UnverifiedJudge />)
        </>
      )}
    </>
  );
}

/** The Comparisons that have any of these Measurements as baseline or candidate. */
const comparisonsUsing = (comparisons: readonly StoredComparison[], ids: ReadonlySet<string>) =>
  comparisons.filter((c) => ids.has(c.baseline.id) || ids.has(c.candidate.id));

/**
 * What both deletions share: asking first, Escape and Cancel to back out, and the reason shown when the server
 * refuses. `perform` is the deletion itself.
 */
function useConfirmedDelete(perform: () => Promise<void>) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    confirming,
    error,
    ask: () => setConfirming(true),
    cancel: () => setConfirming(false),
    /** For the confirmation's `onKeyDown`. */
    onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setConfirming(false);
    },
    confirm: () =>
      void perform().catch((e) => {
        setConfirming(false);
        setError(failureOf(e).message);
      }),
  };
}

/** Delete, which asks first, naming the Comparisons that go with the Measurement. Unavailable while it measures. */
function DeleteMeasurement({
  measurement,
  using,
  onDelete,
}: {
  measurement: MeasurementRecord;
  /** The Comparisons that have it as baseline or candidate. */
  using: readonly StoredComparison[];
  onDelete(id: string): Promise<void>;
}) {
  const del = useConfirmedDelete(() => onDelete(measurement.id));
  if (!del.confirming)
    return (
      <>
        <button
          type="button"
          className="quiet-danger timeline-delete"
          aria-label={`Delete Measurement ${measurementLabel(measurement)}`}
          disabled={measurement.status === "running"}
          title={measurement.status === "running" ? "Stop it before deleting it" : undefined}
          onClick={del.ask}
        >
          Delete
        </button>
        {del.error && (
          <span className="field-note" role="alert">
            {del.error}
          </span>
        )}
      </>
    );
  return (
    <span
      role="group"
      aria-label="Confirm delete"
      className="confirm-delete timeline-confirm"
      onKeyDown={del.onKeyDown}
    >
      <span>
        Delete the Measurement {measurementLabel(measurement)}?{" "}
        {using.length === 0
          ? "No Comparison uses it."
          : `${using.length === 1 ? "A Comparison uses it" : `${using.length} Comparisons use it`}, as baseline or candidate, and ${using.length === 1 ? "is" : "are"} deleted with it: ${using.map(comparisonTitle).join("; ")}.`}
      </span>
      <button type="button" className="danger" onClick={del.confirm}>
        Delete
      </button>
      <button type="button" autoFocus onClick={del.cancel}>
        Cancel
      </button>
    </span>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Delete all Measurements, which asks first with the counts. Unavailable while one measures. */
function DeleteAll({
  workflowName,
  measurements,
  comparisons,
  onDeleteAll,
}: {
  workflowName: string;
  measurements: readonly MeasurementRecord[];
  /** The Comparisons that use any of them. */
  comparisons: number;
  onDeleteAll(): Promise<void>;
}) {
  const del = useConfirmedDelete(onDeleteAll);
  const measuring = measurements.some((m) => m.status === "running");
  if (!del.confirming)
    return (
      <p>
        <button
          type="button"
          className="quiet-danger"
          disabled={measuring}
          title={measuring ? "Stop the Measurement that is measuring first" : undefined}
          onClick={del.ask}
        >
          Delete all Measurements
        </button>
        {del.error && (
          <span className="field-note" role="alert">
            {del.error}
          </span>
        )}
      </p>
    );
  return (
    <p role="group" aria-label="Confirm delete all" className="confirm-delete" onKeyDown={del.onKeyDown}>
      <span>
        Delete {plural(measurements.length, "Measurement", "Measurements")} and{" "}
        {plural(comparisons, "Comparison", "Comparisons")} of {workflowName}? Its Benchmark Cases are kept.
      </span>
      <button type="button" className="danger" onClick={del.confirm}>
        Delete
      </button>
      <button type="button" autoFocus onClick={del.cancel}>
        Cancel
      </button>
    </p>
  );
}

export function MeasurementsBand({
  measurements,
  comparisons,
  workflowId,
  workflowName,
  freshness,
  wide,
  onOpenMeasurement,
  onOpenComparison,
  onCompare,
  onDelete,
  onDeleteAll,
}: {
  measurements: readonly MeasurementRecord[];
  comparisons: readonly StoredComparison[];
  workflowId: string | null;
  /** The open Workflow's name, for the confirmation. */
  workflowName: string;
  /** Whether the Workflow has changed since it was last measured, in words. */
  freshness: { fresh: string; label: string };
  /** The band has room for more: each Measurement with its figures. */
  wide: boolean;
  onOpenMeasurement(id: string): void;
  onOpenComparison(id: string): void;
  /** Opens the Compare sheet, with these Measurements preselected. */
  onCompare(ids?: string[]): void;
  /** Deletes a finished Measurement, and the Comparisons that use it. */
  onDelete(id: string): Promise<void>;
  /** Deletes every Measurement of the open Workflow, and the Comparisons that use them. */
  onDeleteAll(): Promise<void>;
}) {
  const { rows, others } = measurementTimeline(measurements, comparisons, workflowId);
  const ids = new Set(rows.map((r) => r.measurement.id));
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
        {rows.map(({ measurement, next }) => {
          const chip = chipOf(measurement);
          const label = measurementLabel(measurement);
          return (
            <li key={measurement.id}>
              <button type="button" className="timeline-run" onClick={() => onOpenMeasurement(measurement.id)}>
                <span className="timeline-grade">{meanGradeOf(measurement)}</span>
                <span>
                  <strong>{label}</strong>
                  <small>
                    {when(measurement.startedAt)}
                    {(!isComparable(measurement) || measurement.unconfined) && (
                      <>
                        {" · "}
                        <span className="run-status" data-status={chip.status}>
                          {chip.label}
                        </span>
                      </>
                    )}
                    {measurement.unverifiedJudge && (
                      <>
                        {" · "}
                        <UnverifiedJudge />
                      </>
                    )}
                    {wide && ` · ${figuresLine(measurement)}`}
                  </small>
                </span>
              </button>
              <DeleteMeasurement
                measurement={measurement}
                using={comparisonsUsing(comparisons, new Set([measurement.id]))}
                onDelete={onDelete}
              />
              {next && (next.comparison || next.comparable) && (
                <p className="timeline-between">
                  {next.comparison ? (
                    <button type="button" className="link" onClick={() => onOpenComparison(next.comparison!.id)}>
                      <Verdict comparison={next.comparison} /> than {measurementRef(next.older)}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="link quiet"
                      onClick={() => onCompare([next.older.id, measurement.id])}
                    >
                      Compare with {measurementRef(next.older)}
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
          measurements={rows.map((r) => r.measurement)}
          comparisons={comparisonsUsing(comparisons, ids).length}
          onDeleteAll={() => onDeleteAll()}
        />
      )}
    </section>
  );
}
