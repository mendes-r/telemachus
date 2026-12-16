/** What a Benchmark Run's grades say, once no more Trials are to run. */
import type { BenchmarkRunRecord, Side } from "./benchmark-run-record.js";
import type { Benchmark } from "./benchmarks.js";
import { compare } from "./verdict.js";

/** Gives the Benchmark Run its comparison and its suspect Cases, from the grades it has. */
export function conclude(record: BenchmarkRunRecord, benchmark: Benchmark) {
  // A Benchmark Run of one Setup compares nothing; a Comparison does, later, from the results it keeps.
  if (record.measured) {
    record.suspect = benchmark.cases
      .map((c) => ({ case: c.id, graded: record.trials.filter((t) => t.case === c.id && t.grade !== undefined) }))
      .filter((c) => c.graded.length > 0 && c.graded.every((t) => t.grade === 0))
      .map((c) => c.case);
    return;
  }
  const grades = benchmark.cases.map((c) => {
    // Every planned Trial is in the record, so in their order by number the two sides' Trial i are at the same place.
    const trials = (side: Side) =>
      record.trials.filter((t) => t.case === c.id && t.side === side).sort((a, b) => a.number - b.number);
    const of = (side: Side) => trials(side).map((t) => t.grade);
    // A Trial graded 0 because its Run failed is measured like any other; one with no grade is not.
    const measured = (side: Side) =>
      trials(side).flatMap((t) => (t.grade !== undefined && t.measurements ? [t.measurements] : []));
    return {
      case: c.id,
      baseline: of("baseline"),
      candidate: of("candidate"),
      measured: { baseline: measured("baseline"), candidate: measured("candidate") },
    };
  });
  // No verdict from a judge that was let through only to have something to label.
  if (!record.collectingLabels) record.comparison = compare(grades, { ...record, margin: record.margin! });
  record.suspect = grades
    .map((g) => ({
      case: g.case,
      baseline: g.baseline.filter((grade) => grade !== undefined),
      candidate: g.candidate.filter((grade) => grade !== undefined),
    }))
    .filter((g) => g.baseline.length > 0 && g.candidate.length > 0)
    .filter((g) => [...g.baseline, ...g.candidate].every((grade) => grade === 0))
    .map((g) => g.case);
}
