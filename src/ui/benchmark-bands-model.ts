/** What the Benchmark Runs and Comparisons bands list, and what a Comparison's split canvas highlights. */
import type { BenchmarkRunRecord, StoredComparison } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";

export interface RunRow {
  run: BenchmarkRunRecord;
  /** Its Setup matches no commit. */
  draft: boolean;
}

const short = (commit: string | undefined) => (commit ? commit.slice(0, 7) : "draft");

/** The Benchmark Runs of one Workflow's Setups, newest first. Legacy two-sided records are Comparisons. */
export function runsOfWorkflow(runs: readonly BenchmarkRunRecord[], workflowId: string | null): RunRow[] {
  return runs
    .filter((run) => workflowId !== null && run.measured?.workflowId === workflowId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map((run) => ({ run, draft: !run.measured?.version }));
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
