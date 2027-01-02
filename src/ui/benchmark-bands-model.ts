/** What the Measurements band lists, and what a Comparison's split canvas highlights. */
import { isComparable } from "./benchmark-overview-model.js";
import type { MeasurementRecord, StoredComparison } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";

export interface MeasurementRow {
  measurement: MeasurementRecord;
  /** Its Setup matches no commit. */
  draft: boolean;
}

const short = (commit: string | undefined) => (commit ? commit.slice(0, 7) : "draft");

/** The Measurements of one Workflow's Setups, newest first. */
export function measurementsOfWorkflow(
  measurements: readonly MeasurementRecord[],
  workflowId: string | null,
): MeasurementRow[] {
  return measurements
    .filter((m) => workflowId !== null && m.measured?.workflowId === workflowId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map((measurement) => ({ measurement, draft: !measurement.measured?.version }));
}

/** How a Measurement is named in the Measurements band: by the commit it measured, or as a draft. */
export const measurementLabel = ({ measured }: MeasurementRecord) => {
  const commit = measured?.commit ?? measured?.version;
  return commit ? `at ${short(commit)}` : "draft";
};

/** The same after "with" or "than". */
export const measurementRef = ({ measured }: MeasurementRecord) => {
  const commit = measured?.commit ?? measured?.version;
  return commit ? short(commit) : "the draft";
};

export interface TimelineRow {
  measurement: MeasurementRecord;
  /** What joins it to the Measurement before it, when there is one. */
  next?: {
    older: MeasurementRecord;
    /** The Comparison of the two, when one was made. */
    comparison?: StoredComparison;
    /** Both finished, so they can be compared. */
    comparable: boolean;
  };
}

/**
 * The open Workflow's Measurements, newest first, each joined to the one before it by their Comparison when one was
 * made; and the Workflow's other Comparisons, of two that are not next to each other or of another Workflow's.
 */
export function measurementTimeline(
  measurements: readonly MeasurementRecord[],
  comparisons: readonly StoredComparison[],
  workflowId: string | null,
): { rows: TimelineRow[]; others: StoredComparison[] } {
  const mine = measurementsOfWorkflow(measurements, workflowId).map((r) => r.measurement);
  const shown = new Set<string>();
  const rows = mine.map((measurement, i): TimelineRow => {
    const older = mine[i + 1];
    if (!older) return { measurement };
    const comparison = comparisons.find((c) => c.candidate.id === measurement.id && c.baseline.id === older.id);
    if (comparison) shown.add(comparison.id);
    return {
      measurement,
      next: {
        older,
        ...(comparison ? { comparison } : {}),
        comparable: isComparable(measurement) && isComparable(older),
      },
    };
  });
  const others = comparisons.filter(
    (c) =>
      !shown.has(c.id) &&
      workflowId !== null &&
      (c.candidate.workflowId === workflowId || c.baseline.workflowId === workflowId),
  );
  return { rows, others };
}

/** The Steps of each side that differ from the other's, or that only it has. */
export function changedSteps(left: Workflow, right: Workflow): { left: string[]; right: string[] } {
  const of = (own: Workflow, other: Workflow) =>
    own.steps
      .filter((s) => {
        const found = other.steps.find((o) => o.id === s.id);
        return !found || JSON.stringify(found) !== JSON.stringify(s);
      })
      .map((s) => s.id);
  return { left: of(left, right), right: of(right, left) };
}

/** Which Steps to highlight; none are for Setups of two different Workflows, which have no Steps in common. */
export function comparisonHighlights(comparison: StoredComparison, left: Workflow, right: Workflow) {
  return comparison.baseline.workflowId === comparison.candidate.workflowId ? changedSteps(left, right) : undefined;
}

/** A Comparison is only as good as its weaker side: marked when either Measurement's judge was unverified. */
export const unverifiedSides = ({ baseline, candidate }: StoredComparison): string[] => [
  ...(baseline.unverifiedJudge ? ["baseline"] : []),
  ...(candidate.unverifiedJudge ? ["candidate"] : []),
];

export const comparisonTitle = ({ benchmark, baseline, candidate }: StoredComparison) =>
  `${benchmark}: ${baseline.workflowId} at ${short(baseline.version)} against ${candidate.workflowId} at ${short(candidate.version)}`;
