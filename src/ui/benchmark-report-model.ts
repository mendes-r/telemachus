/** What a Benchmark Run's report says, worked out from its record. */
import type { BenchmarkRunRecord, Verdict } from "../engine/index.js";
import { detectableEffect } from "../engine/verdict.js";
import { when } from "./format.js";

export const VERDICT_LABELS: Record<Verdict, string> = {
  better: "Better",
  "better-within-margin": "Better, but not by the margin",
  worse: "Worse",
  "no-meaningful-difference": "No meaningful difference",
  "cant-tell": "Can't tell",
};

/** A grade, or a difference of grades, in points: 0.125 is 12.5. */
const points = (value: number) => Number((value * 100).toFixed(1));
const signed = (value: number) => `${points(value) > 0 ? "+" : ""}${points(value)}`;
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export interface Headline {
  verdict: Verdict;
  label: string;
  detail: string;
  /** Each side's mean grade. Absent, with the difference, when nothing could be compared. */
  baseline?: string;
  candidate?: string;
  difference?: string;
  interval?: string;
}

function detailOf(run: BenchmarkRunRecord): string {
  const { verdict, cases, casesNeeded } = run.comparison!;
  const margin = `${points(run.margin)}-point margin`;
  switch (verdict) {
    case "better":
      return `The candidate is better than the baseline by more than the ${margin}.`;
    case "better-within-margin":
      return `The candidate is better than the baseline, but not proven to be by the ${margin}.`;
    case "worse":
      return "The candidate is worse than the baseline.";
    case "no-meaningful-difference":
      return `Any difference is within the ${margin} either way.`;
    case "cant-tell":
      if (cases < 2) return "At least 2 Benchmark Cases graded on both sides are needed.";
      return casesNeeded === undefined
        ? "More Benchmark Cases are needed."
        : `About ${casesNeeded} Benchmark Cases (${casesNeeded - cases} more) would likely settle it.`;
  }
}

export function headlineOf(run: BenchmarkRunRecord): Headline | undefined {
  const comparison = run.comparison;
  if (!comparison) return undefined;
  const { verdict, baseline, candidate, difference, interval } = comparison;
  return {
    verdict,
    label: VERDICT_LABELS[verdict],
    detail: detailOf(run),
    ...(difference === undefined
      ? {}
      : {
          baseline: `${points(baseline!)}%`,
          candidate: `${points(candidate!)}%`,
          difference: `${signed(difference)} points`,
        }),
    ...(interval ? { interval: `95% interval ${signed(interval[0])} to ${signed(interval[1])} points` } : {}),
  };
}

export function progressOf({ trials }: BenchmarkRunRecord): string {
  const of = (status: string) => trials.filter((t) => t.status === status).length;
  const [running, waiting, notRun] = [of("running"), of("waiting"), of("not-run")];
  return [
    `${trials.length - running - waiting - notRun} of ${count(trials.length, "Trial")} done`,
    ...(running ? [`${running} running`] : []),
    ...(waiting ? [`${waiting} waiting`] : []),
    ...(notRun ? [`${notRun} not run`] : []),
  ].join(" · ");
}

/** What holds a Benchmark Run back, and until when. */
export function pauseOf({ pause }: BenchmarkRunRecord): string | undefined {
  if (!pause) return undefined;
  const { reason, resetsAt, resumesAt } = pause;
  const next = resetsAt
    ? `It goes on at the reset time, ${when(resumesAt)}.`
    : `No reset time was given: it tries again at ${when(resumesAt)}.`;
  return `Paused at a subscription limit: ${reason.replace(/\.$/, "")}. ${next}`;
}

/** Why Trials were left out, once the Benchmark Run is over. */
function stoppedNote({ stopped, budget = 0, spentUsd = 0 }: BenchmarkRunRecord): string[] {
  if (!stopped) return [];
  const why =
    stopped === "operator"
      ? "You stopped it early"
      : `It stopped early, having spent $${spentUsd.toFixed(2)} of its $${budget.toFixed(2)} budget`;
  return [`${why}: the verdict covers only the completed Trials.`];
}

/** How a Benchmark Run is marked in history: by its verdict once it has one, else by where it stands. */
export function chipOf({ status, comparison, pause, stopped }: BenchmarkRunRecord): { status: string; label: string } {
  if (status === "running" && pause) return { status: "paused", label: "Paused" };
  if (status === "running" && stopped) return { status, label: "Stopping" };
  if (comparison) return { status: comparison.verdict, label: VERDICT_LABELS[comparison.verdict] };
  return { status, label: { running: "Running", failed: "Failed", finished: "Finished" }[status] };
}

/** What to have in mind when reading the verdict: what weakens it first, then how every Trial differs from a Run. */
export function notesOf(run: BenchmarkRunRecord): string[] {
  const { suspect = [], unreferenced = [], trials } = run;
  const broken = trials.filter((t) => t.status === "ungraded" && t.errorKind === "infrastructure").length;
  return [
    ...(run.status === "finished" ? stoppedNote(run) : []),
    ...(suspect.length
      ? [
          `Suspect Benchmark Cases, failed by every Trial on both sides: ${suspect.join(", ")}. Check them before blaming a Workflow.`,
        ]
      : []),
    ...(broken
      ? [
          `${count(broken, "Trial")} failed for an infrastructure reason, twice, and ${broken === 1 ? "has" : "have"} no grade.`,
        ]
      : []),
    ...(unreferenced.length
      ? [`Without a reference, so nothing shows they can be solved: ${unreferenced.join(", ")}.`]
      : []),
    "Operator Questions in Trials went unanswered.",
    "Approval Guards were approved automatically.",
    "Trials had no git history.",
  ];
}

/** What a Benchmark Run of this many Benchmark Cases would run, and what it could show. */
export function setupOf(cases: number, k: number): string {
  const trials = `${count(cases * 2 * k, "Trial")}.`;
  if (cases < 2) return `${trials} One Benchmark Case can't give a verdict: add more.`;
  return `${trials} The smallest effect this can likely detect is about ${Math.round(detectableEffect(cases, k) * 100)} points.`;
}
