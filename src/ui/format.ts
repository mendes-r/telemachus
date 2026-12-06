import type { Measure } from "../engine/index.js";

/** Two decimals, or four for an amount that would otherwise round away to nothing. */
const amount = (n: number) => n.toFixed(n < 0.01 ? 4 : 2);

/**
 * What something cost, per unit: money charged, a subscription's estimate, and AI credits. Units that are zero are left
 * out, and none is converted or added to another. A record from before a unit existed doesn't have it.
 */
export function cost({ costUsd = 0, estimatedCostUsd = 0, credits = 0 }: Partial<Measure>): string {
  const parts = [
    costUsd > 0 && `$${amount(costUsd)}`,
    estimatedCostUsd > 0 && `~$${amount(estimatedCostUsd)} est.`,
    credits > 0 &&
      `${credits < 0.01 ? amount(credits) : Number(credits.toFixed(2))} ${credits === 1 ? "credit" : "credits"}`,
  ].filter(Boolean);
  return parts.join(" · ") || "-";
}
export const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
export const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
