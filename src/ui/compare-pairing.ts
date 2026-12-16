/** Which stored Benchmark Runs a Comparison may pair: only those of the same Benchmark. */
import type { BenchmarkResult } from "../engine/index.js";

export interface Pair {
  baseline?: string;
  candidate?: string;
}

/** The results that can be the baseline of `candidate`: its Benchmark's, but not itself. */
export const baselinesFor = (results: BenchmarkResult[], candidate: BenchmarkResult | undefined) =>
  candidate ? results.filter((r) => r.benchmark === candidate.benchmark && r.id !== candidate.id) : [];

/**
 * The pair a sheet opens with. Two ticked runs are the older baseline and the newer candidate. Otherwise the newest
 * result is the candidate and the newest earlier one of its Benchmark is the baseline. `results` are newest first.
 */
export function defaultPair(results: BenchmarkResult[], ticked: string[] = []): Pair {
  const byId = (id: string) => results.find((r) => r.id === id);
  const [a, b] = ticked.map(byId);
  if (a && b && a.benchmark === b.benchmark) {
    const [older, newer] = a.startedAt <= b.startedAt ? [a, b] : [b, a];
    return { baseline: older.id, candidate: newer.id };
  }
  const candidate = a ?? results[0];
  return { candidate: candidate?.id, baseline: baselinesFor(results, candidate)[0]?.id };
}

/** A pair after the Designer changed the candidate: the baseline stays only if it can still be paired with it. */
export function withCandidate(results: BenchmarkResult[], baseline: string | undefined, candidate: string): Pair {
  const options = baselinesFor(
    results,
    results.find((r) => r.id === candidate),
  );
  return { candidate, baseline: options.find((r) => r.id === baseline)?.id ?? options[0]?.id };
}
