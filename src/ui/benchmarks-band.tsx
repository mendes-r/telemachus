/** The Benchmarks band of Benchmark mode: the Benchmarks of the working copy and their Benchmark Cases. */
import { api } from "./api.js";
import { useFetched } from "./use-fetched.js";

export function BenchmarksBand() {
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  return (
    <section aria-label="Benchmarks">
      {benchmarks.error && <p role="alert">{benchmarks.error}</p>}
      {benchmarks.value?.length === 0 && (
        <p className="field-note">
          No Benchmarks yet. Add one under <code>.telemachus/benchmarks/</code> and commit it.
        </p>
      )}
      <ul className="benchmark-list">
        {benchmarks.value?.map((b) => (
          <li key={b.id}>
            <strong>{b.name}</strong>
            {b.uncommitted.length > 0 && <small> (not committed)</small>}
            <ul aria-label={`Benchmark Cases of ${b.name}`}>
              {b.cases.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
