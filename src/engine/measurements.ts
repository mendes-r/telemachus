import type { RunEvent } from "./runs.js";
import { length, ms, outside, type Span } from "./spans.js";

/** What one Visit of a Step (or a Step's Visits, or a whole Run, summed) cost: tokens, money, time, tries, Turns. */
export interface Measure {
  inputTokens: number;
  /**
   * Of `inputTokens`, those that were the context a Step inherited from its Context Bound, sent to the model again.
   * An estimate: the size of the bound's context when the earlier Step ended, for each of this Step's model calls.
   */
  inheritedInputTokens: number;
  /** Of `inputTokens`, those that were the Step's own: `inputTokens` less `inheritedInputTokens`. */
  ownInputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** A subscription host's API-equivalent estimate. Not money charged, and never added to `costUsd`. */
  estimatedCostUsd: number;
  latencyMs: number;
  attempts: number;
  turns: number;
  /** Copilot AI credits; never converted to or added to USD. */
  credits: number;
  /** Operator Questions the Step asked. They take no Turn of their own. */
  questions: number;
  /** Time spent waiting for the Operator's answers; already taken out of `latencyMs`. */
  waitedMs: number;
  /** Visits measured: 1 for one Visit's measurement. Absent from measurements saved before Visits were counted. */
  visits: number;
}

export interface Measurements {
  steps: Record<string, Measure>;
  total: Measure;
  /**
   * The Run's elapsed time: that in which at least one Step was working, waits left out. Never more than the sum of the
   * Steps' times, `total.latencyMs`, and less where Steps in Parallel Paths overlapped. Absent where it isn't known, as in
   * what was saved before it was kept: `durationOf` then takes the sum.
   */
  elapsedMs?: number;
}

/** How long a Run worked: its elapsed time, or the sum of its Steps' times where only that is known. */
export const durationOf = ({ elapsedMs, total }: Measurements): number => elapsedMs ?? total.latencyMs ?? 0;

/** The units a cost is counted in. They are never added to each other. */
export const COST_UNITS = ["costUsd", "estimatedCostUsd", "credits"] as const;

/**
 * Whether a model was called and no cost was counted for it, in any unit: Telemachus has no price for it, so 0 would be
 * no real figure.
 */
export const costUncounted = (m: Measure) =>
  m.inputTokens + m.outputTokens > 0 && COST_UNITS.every((unit) => !(m[unit] > 0));

/** USD per million tokens for one model. */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}
export type Pricing = Record<string, ModelPrice>;

export const emptyMeasure = (): Measure => ({
  inputTokens: 0,
  inheritedInputTokens: 0,
  ownInputTokens: 0,
  outputTokens: 0,
  costUsd: 0,
  estimatedCostUsd: 0,
  latencyMs: 0,
  attempts: 0,
  turns: 0,
  credits: 0,
  questions: 0,
  waitedMs: 0,
  visits: 0,
});
export const emptyMeasurements = (): Measurements => ({ steps: {}, total: emptyMeasure() });

export function costUsd(price: ModelPrice | undefined, inputTokens: number, outputTokens: number): number {
  if (!price) return 0;
  return (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1e6;
}

type Measured = Extract<RunEvent, { type: "step-measured" }>;

/**
 * The measurement of each Visit, in the order the Visits began. A `step-started` begins a Visit; a retry, an Operator's
 * rejection or a resume goes on with the same one. Within a Visit every measurement includes the earlier ones (one taken
 * at a resumable pause, or before the Operator rejected the Output), so a Visit's last measurement stands for it.
 */
export function visitMeasurements(events: readonly RunEvent[]): Measured[] {
  const visits: Measured[] = [];
  const current = new Map<string, number>();
  for (const e of events) {
    if (e.type === "step-started") current.delete(e.step);
    else if (e.type === "step-measured") {
      const at = current.get(e.step) ?? visits.length;
      visits[at] = e;
      current.set(e.step, at);
    }
  }
  return visits;
}

/** Adds `b` into `a`. */
function add(a: Measure, b: Measure): Measure {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    inheritedInputTokens: a.inheritedInputTokens + (b.inheritedInputTokens ?? 0),
    // A Run recorded before the split has only its input tokens, all of them its own.
    ownInputTokens: a.ownInputTokens + (b.ownInputTokens ?? b.inputTokens),
    outputTokens: a.outputTokens + b.outputTokens,
    costUsd: a.costUsd + b.costUsd,
    estimatedCostUsd: a.estimatedCostUsd + (b.estimatedCostUsd ?? 0),
    latencyMs: a.latencyMs + b.latencyMs,
    attempts: a.attempts + b.attempts,
    turns: a.turns + (b.turns ?? 0),
    credits: a.credits + (b.credits ?? 0),
    questions: a.questions + (b.questions ?? 0),
    waitedMs: a.waitedMs + (b.waitedMs ?? 0),
    // A measurement saved before Visits were counted is one Visit's.
    visits: a.visits + (b.visits ?? 1),
  };
}

/** The sum of some Visits' measurements. */
export const sumMeasures = (measures: readonly Measure[]): Measure => measures.reduce(add, emptyMeasure());

/**
 * How long at least one Step was working, of all that was measured. A measurement ends the work it measured, and says how
 * long that lasted, so nothing between a Visit's measurements is taken for work: not a pause, nor the time a decision
 * waits for the other Parallel Paths. Undefined when a measurement has no time, or there is none.
 */
export function elapsedOf(events: readonly RunEvent[]): number | undefined {
  /** By Step, what its current Visit has measured so far, waits included, and its Operator Questions. */
  const visits = new Map<string, { measured: number; waits: Span[] }>();
  const visitOf = (step: string) => {
    const visit = visits.get(step) ?? { measured: 0, waits: [] };
    visits.set(step, visit);
    return visit;
  };
  const worked: Span[] = [];
  let found = false;
  for (const e of events) {
    if (e.type === "step-started") visits.delete(e.step);
    else if (e.type === "question-answered") {
      const start = ms(e.askedAt);
      if (start !== undefined) visitOf(e.step).waits.push({ start, end: start + e.waitedMs });
    } else if (e.type === "step-measured") {
      const end = ms(e.at);
      if (end === undefined) return undefined;
      found = true;
      const visit = visitOf(e.step);
      const measured = e.measure.latencyMs + (e.measure.waitedMs ?? 0);
      worked.push(...outside([{ start: end - (measured - visit.measured), end }], visit.waits));
      visit.measured = measured;
    }
  }
  if (!found) return undefined;
  // The times of events and those of Steps come from two clocks: only the first goes on while the computer sleeps.
  const sum = sumMeasures(visitMeasurements(events).map((v) => v.measure)).latencyMs;
  return Math.min(length(worked), sum);
}

/** What a Run measured, from its events: each Step's Visits summed, and the whole Run. */
export function measurementsOf(events: readonly RunEvent[]): Measurements {
  const visits = visitMeasurements(events);
  const steps: Record<string, Measure> = {};
  for (const v of visits) steps[v.step] = add(steps[v.step] ?? emptyMeasure(), v.measure);
  const elapsedMs = elapsedOf(events);
  return {
    steps,
    total: sumMeasures(visits.map((v) => v.measure)),
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
  };
}
