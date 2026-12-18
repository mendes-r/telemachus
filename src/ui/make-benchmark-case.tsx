/** "Make a Benchmark Case from this Run", in the Run view: its button, and what it asks and says. */
import { useState } from "react";
import { api, errorMessage } from "./api.js";
import { showInBenchmarkMode } from "./benchmark-view.js";

/** Adds the Run's start to the Benchmark of the Run's Workflow, which has one at most. */
export function useMakeBenchmarkCase(runId: string, workflowId: string | undefined) {
  // The Run it was opened for: another Run's view doesn't show it.
  const [opened, setOpened] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const open = opened === runId;

  function press() {
    setMade(null);
    setError(null);
    setOpened(open ? null : runId);
  }

  async function make() {
    if (!workflowId) return;
    setMaking(true);
    setError(null);
    try {
      setMade((await api.benchmarks.addCaseFromRun(workflowId, runId)).id);
    } catch (e) {
      setError(errorMessage(e));
    }
    setMaking(false);
  }

  const button = (
    <button type="button" aria-expanded={open} onClick={press}>
      Make a Benchmark Case from this Run
    </button>
  );
  const popup = open && (
    <div className="start-popup" onKeyDown={(e) => e.key === "Escape" && setOpened(null)}>
      {made ? (
        <div role="status">
          <p>
            Benchmark Case <code>{made}</code> added to the Benchmark of {workflowId}, on the Benchmarks branch. Give it
            a Grader.
          </p>
          <button
            type="button"
            onClick={() => showInBenchmarkMode({ kind: "benchmark", id: workflowId!, editing: { case: made } })}
          >
            Set its Grader in Benchmark mode
          </button>
        </div>
      ) : (
        <form
          aria-label="New Benchmark Case from this Run"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <p>Adds the commit this Run started from, and its Run Inputs, to the Benchmark of {workflowId}.</p>
          <button type="submit" autoFocus disabled={making}>
            Make Benchmark Case
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  return { button, popup };
}
