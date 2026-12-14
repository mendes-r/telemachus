/** What a Benchmark Run's grades say, once no more Trials are to run. */
import type { BenchmarkRunRecord, Side } from "./benchmark-run-record.js";
import type { Benchmark } from "./benchmarks.js";
import { compare } from "./verdict.js";

/** Gives the Benchmark Run its comparison and its suspect Cases, from the grades it has. */
export function conclude(record: BenchmarkRunRecord, benchmark: Benchmark) {
  const grades = benchmark.cases.map((c) => {
    const graded = (side: Side) =>
      record.trials.filter((t) => t.case === c.id && t.side === side && t.grade !== undefined);
    const of = (side: Side) => graded(side).map((t) => t.grade!);
    // A Trial graded 0 because its Run failed is measured like any other; one with no grade is not.
    const measured = (side: Side) => graded(side).flatMap((t) => (t.measurements ? [t.measurements] : []));
    return {
      case: c.id,
      baseline: of("baseline"),
      candidate: of("candidate"),
      measured: { baseline: measured("baseline"), candidate: measured("candidate") },
    };
  });
  record.comparison = compare(grades, record);
  record.suspect = grades
    .filter((g) => g.baseline.length > 0 && g.candidate.length > 0)
    .filter((g) => [...g.baseline, ...g.candidate].every((grade) => grade === 0))
    .map((g) => g.case);
}
