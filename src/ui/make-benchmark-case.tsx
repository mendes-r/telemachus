/** "Make a Benchmark Case from this Run", in the Run view: its button, and what it asks and says. */
import { useState, type FormEvent } from "react";
import type { BenchmarkSummary } from "../engine/index.js";
import { api, errorMessage } from "./api.js";

export function useMakeBenchmarkCase(runId: string) {
  // The Run it was opened for: another Run's view doesn't show it.
  const [opened, setOpened] = useState<string | null>(null);
  const [benchmarks, setBenchmarks] = useState<BenchmarkSummary[]>();
  const [chosen, setChosen] = useState("");
  const [made, setMade] = useState<{ id: string; benchmark: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const open = opened === runId;
  const benchmark = benchmarks?.find((b) => b.id === chosen) ?? benchmarks?.[0];

  async function press() {
    setMade(null);
    setError(null);
    setBenchmarks(undefined);
    setOpened(open ? null : runId);
    if (open) return;
    try {
      setBenchmarks(await api.benchmarks.list());
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function make(event: FormEvent) {
    event.preventDefault();
    if (!benchmark) return;
    setMaking(true);
    setError(null);
    try {
      const { id } = await api.benchmarks.addCaseFromRun(benchmark.id, runId);
      setMade({ id, benchmark: benchmark.name });
    } catch (e) {
      setError(errorMessage(e));
    }
    setMaking(false);
  }

  const button = (
    <button type="button" aria-expanded={open} onClick={() => void press()}>
      Make a Benchmark Case from this Run
    </button>
  );
  const popup = open && (
    <div className="start-popup" onKeyDown={(e) => e.key === "Escape" && setOpened(null)}>
      {made ? (
        <p role="status">
          Benchmark Case <code>{made.id}</code> added to {made.benchmark}. Set its Grader in Benchmark mode, then commit
          it.
        </p>
      ) : benchmarks?.length === 0 ? (
        <p>No Benchmarks yet. Create one in Benchmark mode, with this Run's Run Inputs.</p>
      ) : (
        benchmarks && (
          <form aria-label="New Benchmark Case from this Run" onSubmit={make}>
            <label>
              Benchmark
              <select value={benchmark?.id} autoFocus onChange={(e) => setChosen(e.target.value)}>
                {benchmarks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={making}>
              Make Benchmark Case
            </button>
          </form>
        )
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  return { button, popup };
}
