/** What a Benchmark Run's report says, worked out from its record. */
import type {
  Agreement,
  BenchmarkRunRecord,
  Calibration,
  MeasuredSide,
  Guardrail,
  GuardrailMeasure,
  GuardrailName,
  Performance,
  TrialRecord,
  Verdict,
  Wins,
} from "../engine/index.js";
import { COST_UNITS, costUncounted, type Measure } from "../engine/measurements.js";
import { kappaText } from "../engine/calibration.js";
import { isPassingGrade, splitTrials } from "../engine/judge-panel.js";
import { validityNotes } from "../engine/validity-notes.js";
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
const gradeWords = (grade: number) => (grade === 1 ? "pass" : grade === 0 ? "fail" : String(Number(grade.toFixed(2))));

export const SIDE_NAMES = { baseline: "Baseline", candidate: "Candidate", setup: "Setup" } as const;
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
  /** The large figures: who won the pairs of Trials, or each side's mean grade in an older Benchmark Run. */
  figures: { name: string; value: string }[];
  /** What goes with them, one line each. */
  notes: string[];
}

/** The margin in the words of what the verdict rests on. */
const marginWords = ({ verdictBy, margin }: BenchmarkRunRecord) =>
  verdictBy === "wins" ? `Margin of ${points(margin ?? 0)} pairs in 100` : `${points(margin ?? 0)}-point margin`;

/** How many Trials each Benchmark Case got, per side. */
export const trialsPerCase = ({ k }: BenchmarkRunRecord) => `${count(k, "Trial")} per Benchmark Case`;

/** The margin among the settings fixed at the start. */
export const marginOf = ({ verdictBy, margin }: BenchmarkRunRecord) =>
  verdictBy === "wins" ? `Margin ${points(margin ?? 0)} pairs in 100` : `margin ${points(margin ?? 0)} points`;

const pOf = (p: number) => (p < 0.001 ? "p < 0.001" : `p = ${Number(p.toFixed(3))}`);
/** The level the 95% intervals go by. */
const SIGNIFICANT = 0.05;
/** With fewer Cases, even all of them going one way gives a sign-flip p above the level: 2 / 2^5 = 0.0625. */
const CONFIRMABLE_CASES = 6;

/** What to say when the permutation test and the interval don't agree on whether the sides differ. */
function disagreement({ verdict, cases, wins }: NonNullable<BenchmarkRunRecord["comparison"]>): string[] {
  const p = wins?.pValue;
  if (p === undefined) return [];
  const differs = isBetter(verdict) || verdict === "worse";
  if (differs && p > SIGNIFICANT)
    return [
      `The sign-flip permutation test does not confirm it (${pOf(p)}): treat this verdict with caution.`,
      ...(cases < CONFIRMABLE_CASES
        ? [`It takes at least ${CONFIRMABLE_CASES} Benchmark Cases to confirm a difference.`]
        : []),
    ];
  if (!differs && p <= SIGNIFICANT)
    return [`The sign-flip permutation test does find a difference (${pOf(p)}), though the interval does not.`];
  return [];
}

function verdictDetail(run: BenchmarkRunRecord): string {
  const { verdict, cases, casesNeeded } = run.comparison!;
  const margin = marginWords(run);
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

const detailOf = (run: BenchmarkRunRecord) =>
  [verdictDetail(run), ...disagreement(run.comparison!), ...brokenOf(run).map(breachOf)].join(" ");

const range = ([low, high]: [number, number]) => `${signed(low)} to ${signed(high)}`;

function winFigures({ won, lost, tied, score }: Wins): Headline["figures"] {
  return [
    { name: "Candidate wins", value: `${points(won)}%` },
    { name: "Baseline wins", value: `${points(lost)}%` },
    { name: "Ties", value: `${points(tied)}%` },
    { name: "Net, in pairs out of 100", value: signed(score) },
  ];
}

function winNotes({ pairs, interval, pValue }: Wins): string[] {
  if (!interval) return [];
  return [
    `95% interval of the net: ${range(interval)} pairs out of 100, from ${count(pairs, "pair")} of Trials on the same Benchmark Case.`,
    `Sign-flip permutation test: ${pOf(pValue!)}.`,
  ];
}

/** The mean grades beside the win score, in one line. */
function gradeNote({ baseline, candidate, difference, interval }: NonNullable<BenchmarkRunRecord["comparison"]>) {
  if (difference === undefined) return [];
  const within = interval ? ` (95% interval ${range(interval)} points)` : "";
  return [
    `Mean grade: baseline ${points(baseline!)}%, candidate ${points(candidate!)}%, paired difference ${signed(difference)} points${within}.`,
  ];
}

export function headlineOf(run: BenchmarkRunRecord): Headline | undefined {
  const comparison = run.comparison;
  if (!comparison) return undefined;
  const { verdict, wins, baseline, candidate, difference, interval } = comparison;
  const said = { verdict, label: labelOf(run), detail: detailOf(run) };
  if (run.verdictBy === "wins")
    return {
      ...said,
      figures: wins ? winFigures(wins) : [],
      notes: [...(wins ? winNotes(wins) : []), ...gradeNote(comparison)],
    };
  return {
    ...said,
    figures:
      difference === undefined
        ? []
        : [
            { name: "Baseline mean grade", value: `${points(baseline!)}%` },
            { name: "Candidate mean grade", value: `${points(candidate!)}%` },
            { name: "Paired difference", value: `${signed(difference)} points` },
          ],
    notes: interval ? [`95% interval ${range(interval)} points`] : [],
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

/** How a Benchmark Run is marked in history: by its verdict once it has one, else by where it stands. */
export function chipOf(run: BenchmarkRunRecord): { status: string; label: string } {
  const { status, label } = standingOf(run);
  return { status, label: run.unconfined ? `${label} · unconfined` : label };
}

function standingOf(run: BenchmarkRunRecord): { status: string; label: string } {
  const { status, comparison, pause, stopped } = run;
  if (status === "running" && pause) return { status: "paused", label: "Paused" };
  if (status === "running" && stopped) return { status, label: "Stopping" };
  if (comparison) {
    const net = comparison.wins ? ` (${signed(comparison.wins.score)} pairs in 100)` : "";
    return { status: comparison.verdict, label: `${labelOf(run)}${net}` };
  }
  const finished = run.collectingLabels ? "To label" : "Finished";
  return { status, label: { running: "Running", failed: "Failed", finished }[status] };
}

/** The record's validity notes; while it is still running, what they are so far. */
export const notesOf = (run: BenchmarkRunRecord): string[] => run.validityNotes ?? validityNotes(run);

/** What a Benchmark Run of this many Benchmark Cases would run, and what it could show. */
export function setupOf(cases: number, k: number): string {
  const trials = `${count(cases * 2 * k, "Trial")}.`;
  if (cases < 2) return `${trials} One Benchmark Case can't give a verdict: add more.`;
  const smallest = detectableEffect(cases, k);
  if (smallest >= 1)
    return `${trials} That is too few to likely detect even a candidate that wins every pair: add Benchmark Cases or Trials.`;
  return `${trials} The smallest gain this can likely detect is about ${Math.round(smallest * 100)} more pairs won than lost out of 100.`;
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
  /** What a Benchmark Run of one Setup came to on the Case; absent in a legacy one, which compares sides. */
  mean?: string;
  sides: { name: string; trials: StripTrial[] }[];
}

function resultOf({ status, grade }: TrialRecord): Pick<StripTrial, "result" | "tone"> {
  if (status === "ungraded") return { result: "no grade", tone: "none" };
  if (status !== "graded") return { result: status === "not-run" ? "not run" : status, tone: "none" };
  return { result: gradeWords(grade!), tone: grade === 1 ? "pass" : grade === 0 ? "fail" : "part" };
}

/** The mean grade of a Case's graded Trials, in words. */
function meanOf(trials: TrialRecord[]): { mean?: string } {
  const graded = trials.flatMap((t) => (t.grade === undefined ? [] : [t.grade]));
  if (graded.length === 0) return { mean: "no graded Trial" };
  const mean = graded.reduce((a, b) => a + b, 0) / graded.length;
  return { mean: `mean grade ${points(mean)}%, ${count(graded.length, "graded Trial")}` };
}

/** A strip for each Benchmark Case: its Trials on both sides, in their order. */
export function stripsOf({ trials, suspect = [], measured }: BenchmarkRunRecord): Strip[] {
  const sides = measured ? (["setup"] as const) : SIDES;
  return [...new Set(trials.map((t) => t.case))].sort().map((id) => ({
    case: id,
    suspect: suspect.includes(id),
    ...(measured ? meanOf(trials.filter((t) => t.case === id)) : {}),
    sides: sides.map((side) => ({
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

/** A Workflow Version's mean past Run, if it has one whose whole cost is known. */
function pastRun(performance: Performance, { workflowId, version }: MeasuredSide) {
  // Newest first, so the first is how the Version ran last.
  const found = performance.workflows
    .find((w) => w.workflowId === workflowId)
    ?.versions.find((v) => v.version === version);
  if (!found) return undefined;
  const unpriced = Object.values(found.steps).some(costUncounted);
  return unpriced || cost(found.mean) === "-" ? undefined : found;
}

/** What the Trials are likely to cost, from past Runs of each side's Workflow Version. */
export function estimateOf(
  performance: Performance,
  sides: Record<(typeof SIDES)[number], MeasuredSide>,
  trialsPerSide: number,
): string {
  const total: Pick<Measure, (typeof COST_UNITS)[number]> = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
  let known = 0;
  const parts = SIDES.map((side) => {
    const past = pastRun(performance, sides[side]);
    if (!past) return `${side} no estimate`;
    known++;
    const estimate = { ...total };
    for (const unit of COST_UNITS) {
      estimate[unit] = past.mean[unit] * trialsPerSide;
      total[unit] += estimate[unit];
    }
    return `${side} ${cost(estimate)} (${count(past.runCount, "Run")})`;
  });
  const sum = known === SIDES.length ? `, ${cost(total)} in all` : "";
  return `Estimated cost, from past Runs: ${parts.join(", ")}${sum}.`;
}

/** What the Trials of one Setup are likely to cost, from past Runs of the Workflow Version it matches. */
export function estimateOfSetup(performance: Performance, side: MeasuredSide, trials: number): string {
  const past = side.version ? pastRun(performance, side) : undefined;
  if (!past) return "Estimated cost, from past Runs: none of this Setup.";
  const estimate = { ...past.mean };
  for (const unit of COST_UNITS) estimate[unit] = past.mean[unit] * trials;
  return `Estimated cost, from past Runs: ${cost(estimate)} (${count(past.runCount, "Run")}).`;
}

/** What each judge said of a Trial. */
export function judgementsOf({ judgements = [] }: TrialRecord): { said: string; reasoning?: string }[] {
  return judgements.map(({ judge, grade, reasoning }) => ({
    said: `${judge.profile}: ${grade === undefined ? "no grade" : gradeWords(grade)}`,
    ...(reasoning === undefined ? {} : { reasoning }),
  }));
}

const votesOf = (votes: number) => (votes === 1 ? "1 pass" : `${votes} passes`);

/** What a Judge Panel's votes on a Trial come to, and how; nothing for one judge, whose vote is the grade. */
export function panelGradeOf({ judgements = [], grade, judgeScale }: TrialRecord): string | undefined {
  if (judgements.length < 2) return undefined;
  if (grade === undefined) return "Judge Panel: no grade, since not every member answered.";
  if (judgeScale === "score") return `Judge Panel: ${gradeWords(grade)}, the mean of ${judgements.length} scores.`;
  const passed = judgements.filter((j) => isPassingGrade(j.grade!)).length;
  const failed = judgements.length - passed;
  const tie = passed === failed ? ": a tie fails" : "";
  return `Judge Panel: ${gradeWords(grade)}, by ${votesOf(passed)} and ${count(failed, "fail")}${tie}.`;
}

/** The Trials a Judge Panel split on, each with its votes; nothing when one judge or none judged. */
export function splitsOf({ judges, trials }: BenchmarkRunRecord) {
  if (!judges || judges.length < 2) return undefined;
  return splitTrials(trials).map((trial) => ({
    trial,
    name: `${trial.case}, Trial ${trial.number}, ${SIDE_NAMES[trial.side]}`,
    votes: judgementsOf(trial)
      .map((j) => j.said)
      .join(", "),
  }));
}

/** Who judged a Benchmark Run, and what asking them cost; nothing without a Judge Grader. */
export function judgingOf({ judges, trials }: BenchmarkRunRecord): string | undefined {
  if (!judges) return undefined;
  const named = judges.map((j) => `${j.profile} (${j.model} on ${j.provider})`).join(", ");
  const who = `${judges.length === 1 ? "Judge" : "Judge Panel"}: ${named}.`;
  const calls = trials.flatMap((t) => t.judgements ?? []);
  if (calls.length === 0) return who;
  const total = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
  for (const call of calls) for (const unit of COST_UNITS) total[unit] += call.cost?.[unit] ?? 0;
  const known = calls.every((call) => call.cost);
  return `${who} Judge calls, not part of the Trials' cost: ${known ? cost(total) : "not known"}.`;
}

/** How far the judge or Judge Panel is to be trusted, by its Calibration Labels, and how each member agrees. */
export function calibrationLines({ judges, panel, thresholds }: Calibration): string[] {
  const { minLabels, minKappa, trustedLabels, trustedKappa } = thresholds;
  const agrees = (name: string, { labels, kappa }: Agreement) =>
    `${name}: ${count(labels, "label")}, κ = ${kappaText(kappa)}.`;
  // The thresholds apply to the panel's grade, or to the one judge's.
  const trusted = (name: string, of: Agreement) => {
    const means = {
      refused: `A Benchmark Run needs ${minLabels} labels and κ ${minKappa}.`,
      partial: `Not yet fully calibrated: that takes ${trustedLabels} labels and κ ${trustedKappa}.`,
      full: "Fully calibrated.",
    }[of.trust];
    return `${agrees(name, of)} ${means}`;
  };
  return panel
    ? [trusted("Judge Panel", panel), ...judges.map((j) => agrees(j.judge.profile, j))]
    : judges.map((j) => trusted(j.judge.profile, j));
}

export function labelledSoFar({ passes, fails }: Pick<Calibration, "passes" | "fails">): string {
  const labelled = `${passes} ${passes === 1 ? "pass" : "passes"} and ${count(fails, "fail")}`;
  return `Labelled so far: ${labelled}. Label plenty of fails: only they show up a lenient judge.`;
}

/** A commit as shown: its first seven characters, or "draft" for a Setup that matches none. */
export const short = (commit: string | undefined) => (commit ? commit.slice(0, 7) : "draft");

/** How a measured Setup is named: a commit it was read from, the commit it matches, or a draft of the working copy. */
export const measuredAs = ({ commit, version }: { commit?: string; version?: string }) =>
  commit
    ? `as commit ${short(commit)} has it`
    : version
      ? `as committed at ${short(version)}`
      : "with changes that were not committed, so it is a draft";
