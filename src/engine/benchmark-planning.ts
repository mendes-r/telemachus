/** Which Trials a Benchmark Run runs, and in what order. */
import { SIDES, type Side, type TrialRecord } from "./benchmark-run-record.js";
import type { Benchmark } from "./benchmarks.js";

/** `list` in an order drawn from the random source. */
function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Cases × sides × K Trials in random order (two sides, unless a Benchmark Run measures one Setup), interleaved: each Trial of one side starts next to the other
 * side's Trial of the same Case, so that what drifts over time hits both alike. `random` gives from 0 to 1.
 */
export function planTrials(
  benchmark: Benchmark,
  k: number,
  random: () => number,
  sides: readonly Side[] = SIDES,
): TrialRecord[] {
  const pairs = benchmark.cases.flatMap((c) => Array.from({ length: k }, (_, i) => ({ case: c.id, number: i + 1 })));
  return shuffled(pairs, random).flatMap((pair) =>
    shuffled(sides, random).map((side): TrialRecord => ({ ...pair, side, status: "waiting" })),
  );
}
