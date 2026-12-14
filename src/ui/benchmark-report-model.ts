/** What a Benchmark Run's report says, worked out from its record. */
import type {
  BenchmarkRunRecord,
  BenchmarkSide,
  Guardrail,
  GuardrailMeasure,
  GuardrailName,
  Performance,
  TrialRecord,
  Verdict,
} from "../engine/index.js";
import type { Measure } from "../engine/measurements.js";
import { detectableEffect } from "../engine/verdict.js";
import { cost, duration, num, when } from "./format.js";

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

export const SIDE_NAMES = { baseline: "Baseline", candidate: "Candidate" } as const;
const SIDES = ["baseline", "candidate"] as const;

const MEASURES: Record<GuardrailMeasure, { name: string; limit: GuardrailName; format(value: number): string }> = {
  costUsd: { name: "Cost per Run", limit: "cost", format: (v) => cost({ costUsd: v }) },
  estimatedCostUsd: { name: "Estimated cost per Run", limit: "cost", format: (v) => cost({ estimatedCostUsd: v }) },
  credits: { name: "AI credits per Run", limit: "cost", format: (v) => cost({ credits: v }) },
  turns: { name: "Turns per Run", limit: "turns", format: num },
  latencyMs: { name: "Duration per Run", limit: "duration", format: duration },
  visits: { name: "Visits per Run", limit: "visits", format: num },
};
export const LIMIT_NAMES: Record<GuardrailName, string> = {
  cost: "cost",
  turns: "Turns",
  duration: "duration",
  visits: "Visits",
};

const isBetter = (verdict: Verdict) => verdict === "better" || verdict === "better-within-margin";
const brokenOf = (run: BenchmarkRunRecord) => run.comparison?.guardrails?.filter((g) => g.broken) ?? [];

/** The verdict in words: a gain that breaks a guardrail says both. */
function labelOf(run: BenchmarkRunRecord): string {
  const { verdict } = run.comparison!;
  const label = VERDICT_LABELS[verdict];
  const names = [...new Set(brokenOf(run).map((g) => LIMIT_NAMES[MEASURES[g.measure].limit]))];
  if (names.length === 0 || !isBetter(verdict)) return label;
  const joint = verdict === "better" ? ", but" : ", and";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${label}${joint} over the ${list} ${names.length === 1 ? "guardrail" : "guardrails"}`;
}

function breachOf({ measure, baseline, candidate, limit }: Guardrail): string {
  const above =
    baseline! > 0 ? `${points(candidate! / baseline! - 1)}% above the baseline's` : "above the baseline's 0";
  return `Its ${MEASURES[measure].name} is ${above}, over the limit of ${points(limit!)}%.`;
}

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

function verdictDetail(run: BenchmarkRunRecord): string {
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

const detailOf = (run: BenchmarkRunRecord) => [verdictDetail(run), ...brokenOf(run).map(breachOf)].join(" ");

export function headlineOf(run: BenchmarkRunRecord): Headline | undefined {
  const comparison = run.comparison;
  if (!comparison) return undefined;
  const { verdict, baseline, candidate, difference, interval } = comparison;
  return {
    verdict,
    label: labelOf(run),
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
export function chipOf(run: BenchmarkRunRecord): { status: string; label: string } {
  const { status, comparison, pause, stopped } = run;
  if (status === "running" && pause) return { status: "paused", label: "Paused" };
  if (status === "running" && stopped) return { status, label: "Stopping" };
  if (comparison) return { status: comparison.verdict, label: labelOf(run) };
  return { status, label: { running: "Running", failed: "Failed", finished: "Finished" }[status] };
}

/** What to have in mind when reading the verdict: what weakens it first, then how every Trial differs from a Run. */
export function notesOf(run: BenchmarkRunRecord): string[] {
  const { suspect = [], unreferenced = [], trials } = run;
  const retried = trials.filter((t) => t.retried).length;
  const saturated = [...new Set(trials.map((t) => t.case))].sort().filter((id) => {
    const graded = trials.filter((t) => t.case === id && t.grade !== undefined);
    return SIDES.every((side) => graded.some((t) => t.side === side)) && graded.every((t) => t.grade === 1);
  });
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
    ...(retried
      ? [`${count(retried, "Trial")} ${retried === 1 ? "was" : "were"} run again after an infrastructure failure.`]
      : []),
    ...(saturated.length
      ? [`Passed by every Trial on both sides, so they can show no difference: ${saturated.join(", ")}.`]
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

/** A figure per side, in words. */
export interface FigureRow {
  name: string;
  baseline: string;
  candidate: string;
}

export interface GuardrailRow extends FigureRow {
  difference: string;
  interval?: string;
  limit?: string;
}

function guardrailRow({ measure, baseline, candidate, difference, interval, limit, broken }: Guardrail): GuardrailRow {
  const { name, format } = MEASURES[measure];
  const value = (v: number | undefined) => (v === undefined ? "-" : format(v));
  const change = (v: number) => `${v > 0 ? "+" : "-"}${format(Math.abs(v))}`;
  return {
    name,
    baseline: value(baseline),
    candidate: value(candidate),
    difference: difference === undefined ? "-" : difference === 0 ? "none" : change(difference),
    ...(interval ? { interval: `${change(interval[0])} to ${change(interval[1])}` } : {}),
    ...(limit === undefined || broken === undefined
      ? {}
      : { limit: `At most ${points(limit)}% more: ${broken ? "over" : "within"}` }),
  };
}

/** The guardrails of both sides, and what could not be said of them. */
export function guardrailsOf(run: BenchmarkRunRecord): { rows: GuardrailRow[]; notes: string[] } {
  const { guardrails = [], costUnknown } = run.comparison ?? {};
  const costs = guardrails.filter((g) => MEASURES[g.measure].limit === "cost");
  const apart = costs.some((g) => g.difference === undefined);
  const unchecked =
    run.guardrails?.cost !== undefined && !costs.some((g) => g.broken) && (costUnknown || !costs.length || apart);
  return {
    rows: guardrails.map(guardrailRow),
    notes: [
      ...(costUnknown
        ? [
            "No cost is given: some Trials used a model that Telemachus has no price for, and 0 would not be a real figure.",
          ]
        : []),
      ...(apart
        ? ["The two sides are not billed in the same units, so their costs are not set against each other."]
        : []),
      ...(run.comparison && unchecked ? ["The cost guardrail could not be checked."] : []),
    ],
  };
}

/** pass^k and pass@k of each side; nothing when grades are scores. */
export function reliabilityOf(run: BenchmarkRunRecord): FigureRow[] {
  const reliability = run.comparison?.reliability;
  if (!reliability) return [];
  const { k, baseline, candidate } = reliability;
  const row = (name: string, figure: "everyTime" | "atLeastOnce") => ({
    name,
    baseline: `${points(baseline[figure])}%`,
    candidate: `${points(candidate[figure])}%`,
  });
  return [
    row(`pass^${k}: all of ${count(k, "Trial")} pass`, "everyTime"),
    row(`pass@${k}: at least 1 of ${count(k, "Trial")} passes`, "atLeastOnce"),
  ];
}

/** One Trial on a strip. */
export interface StripTrial {
  number: number;
  result: string;
  tone: "pass" | "fail" | "part" | "none";
  /** The whole of it, for those who can't see where it stands on the strip. */
  name: string;
  runId?: string;
}

export interface Strip {
  case: string;
  suspect: boolean;
  sides: { name: string; trials: StripTrial[] }[];
}

function resultOf({ status, grade }: TrialRecord): Pick<StripTrial, "result" | "tone"> {
  if (status === "ungraded") return { result: "no grade", tone: "none" };
  if (status !== "graded") return { result: status === "not-run" ? "not run" : status, tone: "none" };
  if (grade === 1) return { result: "pass", tone: "pass" };
  if (grade === 0) return { result: "fail", tone: "fail" };
  return { result: String(Number(grade!.toFixed(2))), tone: "part" };
}

/** A strip for each Benchmark Case: its Trials on both sides, in their order. */
export function stripsOf({ trials, suspect = [] }: BenchmarkRunRecord): Strip[] {
  return [...new Set(trials.map((t) => t.case))].sort().map((id) => ({
    case: id,
    suspect: suspect.includes(id),
    sides: SIDES.map((side) => ({
      name: SIDE_NAMES[side],
      trials: trials
        .filter((t) => t.case === id && t.side === side)
        .sort((a, b) => a.number - b.number)
        .map((trial) => {
          const { result, tone } = resultOf(trial);
          const name = `${SIDE_NAMES[side]} Trial ${trial.number} of ${id}: ${result}`;
          return { number: trial.number, result, tone, name, ...(trial.runId ? { runId: trial.runId } : {}) };
        }),
    })),
  }));
}

const UNITS = ["costUsd", "estimatedCostUsd", "credits"] as const;

/** A Workflow Version's mean past Run, if it has one whose whole cost is known. */
function pastRun(performance: Performance, { workflowId, version }: BenchmarkSide) {
  // Newest first, so the first is how the Version ran last.
  const found = performance.workflows
    .find((w) => w.workflowId === workflowId)
    ?.versions.find((v) => v.version === version);
  if (!found) return undefined;
  // A Step that called a model and counted no cost has a model Telemachus has no price for.
  const unpriced = Object.values(found.steps).some(
    (m) => m.inputTokens + m.outputTokens > 0 && UNITS.every((unit) => !(m[unit] > 0)),
  );
  return unpriced || cost(found.mean) === "-" ? undefined : found;
}

/** What the Trials are likely to cost, from past Runs of each side's Workflow Version. */
export function estimateOf(
  performance: Performance,
  sides: Record<(typeof SIDES)[number], BenchmarkSide>,
  trialsPerSide: number,
): string {
  const total: Pick<Measure, (typeof UNITS)[number]> = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
  let known = 0;
  const parts = SIDES.map((side) => {
    const past = pastRun(performance, sides[side]);
    if (!past) return `${side} no estimate`;
    known++;
    const estimate = { ...total };
    for (const unit of UNITS) {
      estimate[unit] = past.mean[unit] * trialsPerSide;
      total[unit] += estimate[unit];
    }
    return `${side} ${cost(estimate)} (${count(past.runCount, "Run")})`;
  });
  const sum = known === SIDES.length ? `, ${cost(total)} in all` : "";
  return `Estimated cost, from past Runs: ${parts.join(", ")}${sum}.`;
}
