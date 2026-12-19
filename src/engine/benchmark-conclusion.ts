/** What a Benchmark Run's grades say, once no more Trials are to run. */
import type { BenchmarkRunRecord } from "./benchmark-run-record.js";
import type { Benchmark } from "./benchmarks.js";

/**
 * Gives the Benchmark Run its suspect Cases, from the grades it has. It compares nothing: a Comparison does, later,
 * from the results it keeps.
 */
export function conclude(record: BenchmarkRunRecord, benchmark: Benchmark) {
  record.suspect = benchmark.cases
    .map((c) => ({ case: c.id, graded: record.trials.filter((t) => t.case === c.id && t.grade !== undefined) }))
    .filter((c) => c.graded.length > 0 && c.graded.every((t) => t.grade === 0))
    .map((c) => c.case);
}
