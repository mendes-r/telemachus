import type { RunEvent } from "./runs.js";

/** What one Step (or a whole Run, summed) cost: tokens, money, time, tries. */
export interface Measure {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  attempts: number;
}

export interface Measurements {
  steps: Record<string, Measure>;
  total: Measure;
}

/** USD per million tokens for one model. */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}
export type Pricing = Record<string, ModelPrice>;

export const emptyMeasure = (): Measure => ({ inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, attempts: 0 });
export const emptyMeasurements = (): Measurements => ({ steps: {}, total: emptyMeasure() });

export function costUsd(price: ModelPrice | undefined, inputTokens: number, outputTokens: number): number {
  if (!price) return 0;
  return (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1e6;
}

/**
 * The figures of a Run, worked out from its events: each Step summed over its Visits, the Run summed over its Steps.
 * `step-measured` is cumulative within a Visit (it is announced as each Attempt ends), so only the last one between
 * two `step-started` of a Step counts. Working from events also reads Runs recorded before figures were summed.
 */
export function measurementsOf(events: RunEvent[]): Measurements {
  const visits = new Map<string, Measure[]>();
  const unmeasured = new Set<string>();
  for (const e of events) {
    if (e.type === "step-started") unmeasured.add(e.step);
    if (e.type !== "step-measured") continue;
    const measures = visits.get(e.step) ?? [];
    // No new Visit since the last measure: this one includes it.
    if (!unmeasured.delete(e.step)) measures.pop();
    visits.set(e.step, [...measures, e.measure]);
  }
  const steps = Object.fromEntries([...visits].map(([step, measures]) => [step, sum(measures)]));
  return { steps, total: sum(Object.values(steps)) };
}

export function subtract(from: Measure, taken: Measure): Measure {
  return {
    inputTokens: from.inputTokens - taken.inputTokens,
    outputTokens: from.outputTokens - taken.outputTokens,
    costUsd: from.costUsd - taken.costUsd,
    latencyMs: from.latencyMs - taken.latencyMs,
    attempts: from.attempts - taken.attempts,
  };
}

function sum(measures: Measure[]): Measure {
  const total = emptyMeasure();
  for (const m of measures) {
    total.inputTokens += m.inputTokens;
    total.outputTokens += m.outputTokens;
    total.costUsd += m.costUsd;
    total.latencyMs += m.latencyMs;
    total.attempts += m.attempts;
  }
  return total;
}
