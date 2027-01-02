/** What a Case's Measurements say, as the Case's panel shows it: one row each, in the order they are given. */
import type { CaseRun } from "../engine/index.js";

export interface CaseRunRow {
  id: string;
  startedAt: string;
  /** The Setup it measured. */
  measured: string;
  /** What its Trials did. */
  summary: string;
  /** Why a Comparison leaves it out of this Case, or why it has no Trials on it. */
  note?: string;
  unverifiedJudge?: true;
  trials: CaseRun["trials"];
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function caseRunRows(runs: CaseRun[]): CaseRunRow[] {
  return runs.map(({ id, startedAt, status, measured, trials, excluded, changed, unverifiedJudge }) => {
    const graded = trials.filter((t) => t.grade !== undefined);
    const passed = graded.filter((t) => t.grade === 1).length;
    const ungraded = trials.filter((t) => t.status === "ungraded" || t.status === "not-run").length;
    const summary =
      excluded || trials.length === 0
        ? "No Trials"
        : graded.length === 0
          ? status === "running" || trials.some((t) => t.status === "waiting" || t.status === "running")
            ? "No Trial graded yet"
            : "No Trial graded"
          : `${passed} of ${plural(graded.length, "graded Trial")} passed${ungraded > 0 ? `; ${ungraded} not graded` : ""}`;
    const note = excluded
      ? `Excluded from this Measurement: ${excluded.join("; ")}`
      : changed === "grader"
        ? "Left out of Comparisons on this Benchmark Case: its criteria or hidden files changed since"
        : changed === "case"
          ? "Left out of Comparisons on this Benchmark Case: its start commit or Run Inputs changed since"
          : undefined;
    return {
      id,
      startedAt,
      measured: measured.version
        ? `Version ${measured.version.slice(0, 7)}`
        : measured.commit
          ? `Commit ${measured.commit.slice(0, 7)}`
          : "Working copy, not committed",
      summary,
      note,
      ...(unverifiedJudge ? { unverifiedJudge } : {}),
      trials,
    };
  });
}
