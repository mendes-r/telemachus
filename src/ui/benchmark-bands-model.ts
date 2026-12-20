/** What the Benchmark Runs band lists, and what a Comparison's split canvas highlights. */
import type { BenchmarkRunRecord, StoredComparison } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";

export interface RunRow {
  run: BenchmarkRunRecord;
  /** Its Setup matches no commit. */
  draft: boolean;
}

const short = (commit: string | undefined) => (commit ? commit.slice(0, 7) : "draft");

/** The Benchmark Runs of one Workflow's Setups, newest first. */
export function runsOfWorkflow(runs: readonly BenchmarkRunRecord[], workflowId: string | null): RunRow[] {
  return runs
    .filter((run) => workflowId !== null && run.measured?.workflowId === workflowId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map((run) => ({ run, draft: !run.measured?.version }));
}

/** How a Benchmark Run is named in the Benchmark Runs band: by the commit it measured, or as a draft. */
export const runLabel = ({ measured }: BenchmarkRunRecord) => {
  const commit = measured?.commit ?? measured?.version;
  return commit ? `at ${short(commit)}` : "draft";
};

export interface TimelineRow {
  run: BenchmarkRunRecord;
  /** What joins it to the Benchmark Run before it, when there is one. */
  next?: {
    older: BenchmarkRunRecord;
    /** The Comparison of the two, when one was made. */
    comparison?: StoredComparison;
    /** Both finished, so they can be compared. */
    comparable: boolean;
  };
}

/**
 * The open Workflow's Benchmark Runs, newest first, each joined to the one before it by their Comparison when one was
 * made; and the Workflow's other Comparisons, of two that are not next to each other or of another Workflow's.
 */
export function runTimeline(
  runs: readonly BenchmarkRunRecord[],
  comparisons: readonly StoredComparison[],
  workflowId: string | null,
): { rows: TimelineRow[]; others: StoredComparison[] } {
  const mine = runsOfWorkflow(runs, workflowId).map((r) => r.run);
  const shown = new Set<string>();
  const rows = mine.map((run, i): TimelineRow => {
    const older = mine[i + 1];
    if (!older) return { run };
    const comparison = comparisons.find((c) => c.candidate.id === run.id && c.baseline.id === older.id);
    if (comparison) shown.add(comparison.id);
    return {
      run,
      next: {
        older,
        ...(comparison ? { comparison } : {}),
        comparable: run.status === "finished" && older.status === "finished",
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

export const comparisonTitle = ({ benchmark, baseline, candidate }: StoredComparison) =>
  `${benchmark}: ${baseline.workflowId} at ${short(baseline.version)} against ${candidate.workflowId} at ${short(candidate.version)}`;
