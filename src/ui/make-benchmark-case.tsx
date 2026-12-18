/** "Make a Benchmark Case from this Run", in the Run view: its button, and what it asks and says. */
import { useState, type FormEvent } from "react";
import type { BenchmarkSummary } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { showInBenchmarkMode } from "./benchmark-view.js";
import { fileSize } from "./format.js";

export function useMakeBenchmarkCase(runId: string) {
  // The Run it was opened for: another Run's view doesn't show it.
  const [opened, setOpened] = useState<string | null>(null);
  const [benchmarks, setBenchmarks] = useState<BenchmarkSummary[]>();
  const [chosen, setChosen] = useState("");
  const [made, setMade] = useState<{ id: string; benchmarkId: string; benchmark: string; files: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [portable, setPortable] = useState(false);
  // What a portable Case would copy: said before anything is.
  const [copied, setCopied] = useState<{ files: number; bytes: number }>();
  const open = opened === runId;
  const benchmark = benchmarks?.find((b) => b.id === chosen) ?? benchmarks?.[0];

  async function press() {
    setMade(null);
    setError(null);
    setBenchmarks(undefined);
    setPortable(false);
    setCopied(undefined);
    setOpened(open ? null : runId);
    if (open) return;
    try {
      setBenchmarks(await api.benchmarks.list());
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function choose(withFiles: boolean) {
    setPortable(withFiles);
    setCopied(undefined);
    setError(null);
    if (!withFiles) return;
    try {
      setCopied(await api.benchmarks.startingFilesFromRun(runId));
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
      const { id, startingFiles } = await api.benchmarks.addCaseFromRun(benchmark.id, runId, portable);
      setMade({ id, benchmarkId: benchmark.id, benchmark: benchmark.name, files: startingFiles.length });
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
        <div role="status">
          <p>
            Benchmark Case <code>{made.id}</code> added to {made.benchmark}
            {made.files > 0 && ` with its Starting Files (${made.files})`}. Give it a Grader, then commit it.
          </p>
          <button
            type="button"
            onClick={() => showInBenchmarkMode({ kind: "benchmark", id: made.benchmarkId, editing: { case: made.id } })}
          >
            Set its Grader in Benchmark mode
          </button>
        </div>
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
            <label className="checkbox">
              <input type="checkbox" checked={portable} onChange={(e) => void choose(e.target.checked)} />
              With Starting Files
            </label>
            {portable && copied && (
              <p role="status">
                This copies {copied.files} {copied.files === 1 ? "file" : "files"} ({fileSize(copied.bytes)}), all that
                is tracked in the commit this Run started from, into the Benchmark for you to commit. The Case then
                works in any Workspace.
              </p>
            )}
            <button type="submit" disabled={making || (portable && !copied)}>
              {portable ? "Copy files and make Benchmark Case" : "Make Benchmark Case"}
            </button>
          </form>
        )
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  return { button, popup };
}
