/**
 * What Benchmark mode's overview, a Benchmark Run's summary and Builder mode's measurement note say, worked out from
 * Benchmark Run records.
 */
import type { BenchmarkRunRecord } from "../engine/index.js";
import { COST_UNITS, type Measure } from "../engine/measurements.js";
import { saturatedCases } from "../engine/validity-notes.js";
import { cost, duration } from "./format.js";

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
/** "a", "a and b", "a, b and c". */
const listed = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const percent = (share: number) => `${Math.round(share * 100)}%`;

export interface RunSummary {
  /** The mean grade of the graded Trials, from 0 to 1: the share that passed for a Grader that passes or fails. */
  meanGrade?: number;
  graded: number;
  trials: number;
  /** What the Trials spent, in each unit, never added to each other. */
  cost: Partial<Measure>;
  /** From start to finish, once it has finished. */
  durationMs?: number;
}

export function summaryOf(run: BenchmarkRunRecord): RunSummary {
  const grades = run.trials.flatMap((t) => (t.grade === undefined ? [] : [t.grade]));
  const spent: Partial<Measure> = {};
  for (const unit of COST_UNITS)
    spent[unit] = run.trials.reduce((sum, t) => sum + (t.measurements?.total[unit] ?? 0), 0);
  return {
    ...(grades.length ? { meanGrade: grades.reduce((a, b) => a + b, 0) / grades.length } : {}),
    graded: grades.length,
    trials: run.trials.length,
    cost: spent,
    ...(run.finishedAt ? { durationMs: Date.parse(run.finishedAt) - Date.parse(run.startedAt) } : {}),
  };
}

/** The mean grade as a percentage, or a dash while nothing is graded. */
export const meanGradeOf = (run: BenchmarkRunRecord) => {
  const { meanGrade } = summaryOf(run);
  return meanGrade === undefined ? "–" : percent(meanGrade);
};

/** What a Benchmark Run did besides its mean grade: "24 graded Trials of 25 · $1.20 · 14 min 3 s". */
export function figuresLine(run: BenchmarkRunRecord): string {
  const { graded, trials, cost: spent, durationMs } = summaryOf(run);
  if (graded === 0) return "No Trial graded yet";
  const spentText = cost(spent);
  return [
    `${count(graded, "graded Trial")}${graded === trials ? "" : ` of ${trials}`}`,
    ...(spentText === "-" ? [] : [spentText]),
    ...(durationMs === undefined ? [] : [duration(durationMs)]),
  ].join(" · ");
}

/** One line: "Mean grade 96% over 24 graded Trials of 25 · $1.20 · 14 min 3 s". */
export function summaryLine(run: BenchmarkRunRecord): string {
  const { meanGrade } = summaryOf(run);
  return meanGrade === undefined ? "No Trial graded yet" : `Mean grade ${percent(meanGrade)} over ${figuresLine(run)}`;
}

/** What to read before the figures: Benchmark Cases that can't tell Workflows apart, or that nothing can solve. */
export function attentionOf(run: BenchmarkRunRecord): string[] {
  const { suspect = [] } = run;
  const saturated = saturatedCases(run);
  const cases = new Set(run.trials.map((t) => t.case)).size;
  return [
    ...(suspect.length
      ? [`Every Trial failed ${listed(suspect)}: check those Benchmark Cases before blaming the Workflow.`]
      : []),
    ...(saturated.length && saturated.length === cases
      ? [
          "Every Trial passed every Benchmark Case, so this Benchmark can't tell a better Workflow from a worse one. Add harder Benchmark Cases.",
        ]
      : saturated.length
        ? [
            `Every Trial passed ${listed(saturated)}, so those Benchmark Cases can't tell a better Workflow from a worse one. Add harder ones.`,
          ]
        : []),
  ];
}

const newestFirst = (a: BenchmarkRunRecord, b: BenchmarkRunRecord) => b.startedAt.localeCompare(a.startedAt);

/** The newest Benchmark Run of a Workflow, on one Benchmark or on any. */
export function latestOf(
  runs: readonly BenchmarkRunRecord[],
  workflowId: string,
  benchmark?: string,
): BenchmarkRunRecord | undefined {
  return runs
    .filter((r) => r.measured?.workflowId === workflowId && (benchmark === undefined || r.benchmark === benchmark))
    .sort(newestFirst)[0];
}

/** The finished Benchmark Run of the same Workflow and Benchmark before `run`, to compare it with. */
export function previousOf(runs: readonly BenchmarkRunRecord[], run: BenchmarkRunRecord) {
  return runs
    .filter(
      (r) =>
        r.id !== run.id &&
        r.status === "finished" &&
        r.benchmark === run.benchmark &&
        r.measured?.workflowId === run.measured?.workflowId &&
        r.startedAt < run.startedAt,
    )
    .sort(newestFirst)[0];
}

export type Freshness = "unmeasured" | "measuring" | "unsaved" | "changed" | "current" | "unknown";

/**
 * Whether the newest Benchmark Run measured the Workflow as it is now: its Setup against the working copy's, `hash`,
 * which is undefined until it is known. Unsaved edits come first: no Benchmark Run measures them.
 */
export function freshnessOf(
  latest: BenchmarkRunRecord | undefined,
  hash: string | undefined,
  dirty: boolean,
): { fresh: Freshness; label: string } {
  if (!latest) return { fresh: "unmeasured", label: "Not measured yet" };
  if (latest.status === "running") return { fresh: "measuring", label: "Being measured" };
  if (dirty) return { fresh: "unsaved", label: "Unsaved edits are not measured" };
  if (hash === undefined) return { fresh: "unknown", label: "" };
  return latest.measured?.setup === hash
    ? { fresh: "current", label: "Measured as it is now" }
    : { fresh: "changed", label: "Changed since it was measured" };
}
