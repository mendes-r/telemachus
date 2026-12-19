/** Which Trials a Benchmark Run runs, and in what order. */
import type { TrialRecord } from "./benchmark-run-record.js";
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

/** Cases × K Trials in random order, so that what drifts over time hits every Case alike. `random` gives from 0 to 1. */
export function planTrials(benchmark: Benchmark, k: number, random: () => number): TrialRecord[] {
  const pairs = benchmark.cases.flatMap((c) => Array.from({ length: k }, (_, i) => ({ case: c.id, number: i + 1 })));
  return shuffled(pairs, random).map((pair): TrialRecord => ({ ...pair, side: "setup", status: "waiting" }));
}
