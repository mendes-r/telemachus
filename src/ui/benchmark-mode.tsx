import { useEffect, useState, type FormEvent } from "react";
import type { BenchmarkRunRecord, BenchmarkSide, BenchmarkSummary, WorkflowVersion } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { when } from "./format.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { useBenchmarkRuns, useWorkflows } from "./use-live-data.js";

const short = (commit: string) => commit.slice(0, 7);

/**
 * What `load` answers, read again when `key` changes and when the window is focused: a commit made meanwhile changes
 * what is committed, and nothing announces it.
 */
function useFetched<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; value?: T; error?: string }>({ key });
  useEffect(() => {
    let current = true;
    const read = () =>
      load()
        .then((value) => current && setState({ key, value }))
        .catch((e) => current && setState({ key, error: errorMessage(e) }));
    void read();
    window.addEventListener("focus", read);
    return () => {
      current = false;
      window.removeEventListener("focus", read);
    };
    // `key` says what `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { key };
}

interface Picked {
  workflowId: string;
  /** Empty for the newest. */
  version: string;
}

/** One side of the comparison: a Workflow, and one of its Workflow Versions. */
function usePickedSide() {
  const workflows = useWorkflows();
  const [picked, setPicked] = useState<Picked>({ workflowId: "", version: "" });
  const workflowId = picked.workflowId || workflows[0]?.id || "";
  const versions = useFetched<WorkflowVersion[]>(workflowId, () =>
    workflowId ? api.workflows.versions(workflowId) : Promise.resolve([]),
  );
  const version = picked.version || versions.value?.[0]?.commit || "";
  return { workflows, workflowId, version, versions, setPicked };
}

function SidePicker({ label, side }: { label: string; side: ReturnType<typeof usePickedSide> }) {
  const { workflows, workflowId, version, versions, setPicked } = side;
  return (
    <fieldset>
      <legend>{label}</legend>
      <label>
        {label} Workflow
        <select value={workflowId} onChange={(e) => setPicked({ workflowId: e.target.value, version: "" })}>
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.workflow?.name ?? w.id}
            </option>
          ))}
        </select>
      </label>
      <label>
        {label} Workflow Version
        <select value={version} onChange={(e) => setPicked({ workflowId, version: e.target.value })}>
          {versions.value?.map((v) => (
            <option key={v.commit} value={v.commit}>
              {short(v.commit)} {v.message} ({when(v.date)})
            </option>
          ))}
        </select>
      </label>
      {versions.value?.length === 0 && workflowId && (
        <p role="status">This Workflow has no Workflow Version. Commit it first.</p>
      )}
      {versions.error && <p role="alert">{versions.error}</p>}
    </fieldset>
  );
}

function NewBenchmarkRun() {
  const benchmarks = useFetched<BenchmarkSummary[]>("benchmarks", api.benchmarks.list);
  const [chosen, setChosen] = useState("");
  const benchmark = benchmarks.value?.find((b) => b.id === chosen) ?? benchmarks.value?.[0];
  const baseline = usePickedSide();
  const candidate = usePickedSide();
  const [keep, setKeep] = useState(false);
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!benchmark) return;
    setStarting(true);
    setFailure(null);
    const sideOf = ({ workflowId, version }: ReturnType<typeof usePickedSide>): BenchmarkSide => ({
      workflowId,
      version,
    });
    try {
      await api.benchmarkRuns.start({
        benchmark: benchmark.id,
        baseline: sideOf(baseline),
        candidate: sideOf(candidate),
        keepTrialRepositories: keep,
      });
    } catch (e) {
      setFailure(failureOf(e));
    } finally {
      setStarting(false);
    }
  }

  return (
    <section aria-label="New Benchmark Run">
      <h2>New Benchmark Run</h2>
      {benchmarks.error && <p role="alert">{benchmarks.error}</p>}
      {benchmarks.value?.length === 0 ? (
        <p>
          No Benchmarks yet. Add one under <code>.telemachus/benchmarks/</code> and commit it.
        </p>
      ) : (
        <form onSubmit={start}>
          <label>
            Benchmark
            <select value={benchmark?.id ?? ""} onChange={(e) => setChosen(e.target.value)}>
              {benchmarks.value?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.cases.length} {b.cases.length === 1 ? "Benchmark Case" : "Benchmark Cases"})
                </option>
              ))}
            </select>
          </label>
          {!!benchmark?.uncommitted.length && (
            <div role="status">
              <p>Commit these files before starting:</p>
              <ul>
                {benchmark.uncommitted.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <SidePicker label="Baseline" side={baseline} />
          <SidePicker label="Candidate" side={candidate} />
          <label className="checkbox">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            Keep Trial repositories
          </label>
          <button type="submit" disabled={starting || !benchmark || !baseline.version || !candidate.version}>
            Start Benchmark Run
          </button>
          {failure && <p role="alert">{failure.message}</p>}
        </form>
      )}
    </section>
  );
}

const SIDE_NAMES = { baseline: "Baseline", candidate: "Candidate" } as const;

function BenchmarkRun({ run, onOpenRun }: { run: BenchmarkRunRecord; onOpenRun(id: string): void }) {
  return (
    <article aria-label={`Benchmark Run of ${run.benchmark}`}>
      <h3>
        {run.benchmark} · {when(run.startedAt)} · {run.status}
      </h3>
      <p>
        Baseline <code>{run.baseline.workflowId}</code> at <code>{short(run.baseline.version)}</code>, candidate{" "}
        <code>{run.candidate.workflowId}</code> at <code>{short(run.candidate.version)}</code>.
      </p>
      {run.error && <p role="alert">{run.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Benchmark Case</th>
            <th>Side</th>
            <th>Grade</th>
            <th>Trial</th>
          </tr>
        </thead>
        <tbody>
          {run.trials.map((trial) => (
            <tr key={`${trial.case} ${trial.side}`}>
              <td>{trial.case}</td>
              <td>{SIDE_NAMES[trial.side]}</td>
              <td>
                {trial.status === "graded" ? trial.grade : trial.status}
                {trial.error && <p>{trial.error}</p>}
                {trial.graderOutput && (
                  <details>
                    <summary>Grader output</summary>
                    <pre>{trial.graderOutput}</pre>
                  </details>
                )}
              </td>
              <td>
                {trial.runId && (
                  <button type="button" onClick={() => onOpenRun(trial.runId!)}>
                    Open in Run view
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

/** Benchmark mode: start Benchmark Runs and see each Trial's grade. */
export function BenchmarkMode({ onOpenRun }: { onOpenRun(runId: string): void }) {
  const runs = useBenchmarkRuns();
  return (
    <div className="benchmark-mode">
      <NewBenchmarkRun />
      <section aria-label="Benchmark Runs">
        <h2>Benchmark Runs</h2>
        {runs.length === 0 && <p>None yet.</p>}
        {runs.map((run) => (
          <BenchmarkRun key={run.id} run={run} onOpenRun={onOpenRun} />
        ))}
      </section>
    </div>
  );
}
