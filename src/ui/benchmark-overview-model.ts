/**
 * What Benchmark mode's overview, a Measurement's summary and Builder mode's measurement note say, worked out from
 * Measurement records.
 */
import type { MeasurementRecord } from "../engine/index.js";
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

export function summaryOf(run: MeasurementRecord): RunSummary {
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
export const meanGradeOf = (run: MeasurementRecord) => {
  const { meanGrade } = summaryOf(run);
  return meanGrade === undefined ? "–" : percent(meanGrade);
};

/** What a Measurement did besides its mean grade: "24 graded Trials of 25 · $1.20 · 14 min 3 s". */
export function figuresLine(run: MeasurementRecord): string {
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
export function summaryLine(run: MeasurementRecord): string {
  const { meanGrade } = summaryOf(run);
  return meanGrade === undefined ? "No Trial graded yet" : `Mean grade ${percent(meanGrade)} over ${figuresLine(run)}`;
}

/** What to read before the figures: Benchmark Cases that can't tell Workflows apart, or that nothing can solve. */
export function attentionOf(run: MeasurementRecord): string[] {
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

const newestFirst = (a: MeasurementRecord, b: MeasurementRecord) => b.startedAt.localeCompare(a.startedAt);

/** The newest Measurement of a Workflow, on one Benchmark or on any. */
export function latestOf(
  runs: readonly MeasurementRecord[],
  workflowId: string,
  benchmark?: string,
): MeasurementRecord | undefined {
  return runs
    .filter((r) => r.measured?.workflowId === workflowId && (benchmark === undefined || r.benchmark === benchmark))
    .sort(newestFirst)[0];
}

/**
 * Whether a Measurement can be compared: it finished, and was not made only to collect results to label, which keeps no
 * summary for a Comparison to read.
 */
export const isComparable = (run: MeasurementRecord) => run.status === "finished" && !run.collectingLabels;

/** The Measurement of the same Workflow and Benchmark before `run` that it can be compared with. */
export function previousOf(runs: readonly MeasurementRecord[], run: MeasurementRecord) {
  if (!isComparable(run)) return undefined;
  return runs
    .filter(
      (r) =>
        r.id !== run.id &&
        isComparable(r) &&
        r.benchmark === run.benchmark &&
        r.measured?.workflowId === run.measured?.workflowId &&
        r.startedAt < run.startedAt,
    )
    .sort(newestFirst)[0];
}

export type Freshness = "unmeasured" | "measuring" | "unsaved" | "changed" | "current" | "unknown";

/**
 * Whether the newest Measurement measured the Workflow as it is now: its Setup against the working copy's, `hash`,
 * which is undefined until it is known. Unsaved edits come first: no Measurement measures them.
 */
export function freshnessOf(
  latest: MeasurementRecord | undefined,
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
