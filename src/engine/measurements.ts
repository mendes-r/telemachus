/** What one Step (or a whole Run, summed) cost: tokens, money, time, tries, Turns. */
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
});
export const emptyMeasurements = (): Measurements => ({ steps: {}, total: emptyMeasure() });

export function costUsd(price: ModelPrice | undefined, inputTokens: number, outputTokens: number): number {
  if (!price) return 0;
  return (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1e6;
}

/** Records one Step's Measure and re-sums the Run total. */
export function recordStep(m: Measurements, step: string, measure: Measure): void {
  m.steps[step] = measure;
  const total = emptyMeasure();
  for (const s of Object.values(m.steps)) {
    total.inputTokens += s.inputTokens;
    total.inheritedInputTokens += s.inheritedInputTokens ?? 0;
    // A Run recorded before the split has only its input tokens, all of them its own.
    total.ownInputTokens += s.ownInputTokens ?? s.inputTokens;
    total.outputTokens += s.outputTokens;
    total.costUsd += s.costUsd;
    total.estimatedCostUsd += s.estimatedCostUsd;
    total.latencyMs += s.latencyMs;
    total.attempts += s.attempts;
    total.turns += s.turns;
    total.credits += s.credits;
    total.questions += s.questions;
    total.waitedMs += s.waitedMs;
  }
  m.total = total;
}
