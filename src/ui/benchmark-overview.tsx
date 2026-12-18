/**
 * Benchmark mode's overview of the open Workflow: one card for each Benchmark, with how the Workflow did on it last
 * and whether it has changed since, and the ways on from there.
 */
import type { BenchmarkRunRecord, BenchmarkSummary } from "../engine/index.js";
import { figuresLine, freshnessOf, latestOf, meanGradeOf, previousOf } from "./benchmark-overview-model.js";
import { chipOf } from "./benchmark-report-model.js";
import { when } from "./format.js";

const casesText = (n: number) => `${n} ${n === 1 ? "Benchmark Case" : "Benchmark Cases"}`;

export interface OverviewActions {
  onOpenBenchmark(id: string): void;
  onOpenRun(id: string): void;
  onMeasure(benchmarkId: string): void;
  /** Compares a Benchmark Run with the one before it. */
  onCompare(runId: string): void;
  onNewBenchmark(): void;
}

function BenchmarkCard({
  benchmark,
  runs,
  workflowId,
  hash,
  dirty,
  actions,
}: {
  benchmark: BenchmarkSummary;
  runs: readonly BenchmarkRunRecord[];
  workflowId: string;
  hash?: string;
  dirty: boolean;
  actions: OverviewActions;
}) {
  const latest = latestOf(runs, workflowId, benchmark.id);
  const previous = latest && previousOf(runs, latest);
  const { fresh, label } = freshnessOf(latest, hash, dirty);
  const empty = benchmark.cases.length === 0;
  return (
    <li className="benchmark-card" aria-label={`Benchmark ${benchmark.name}`}>
      <header>
        <h3>
          <button type="button" className="link" onClick={() => actions.onOpenBenchmark(benchmark.id)}>
            {benchmark.name}
          </button>
        </h3>
        <small>
          {casesText(benchmark.cases.length)}
          {benchmark.uncommitted.length > 0 && " · not committed"}
        </small>
      </header>
      {latest ? (
        <>
          <p className="card-figure">
            {meanGradeOf(latest)}
            <small> mean grade</small>
          </p>
          <p className="field-note">{figuresLine(latest)}</p>
          <p className="field-note">
            {when(latest.startedAt)} ·{" "}
            <span className="run-status" data-status={chipOf(latest).status}>
              {chipOf(latest).label}
            </span>
            {label && (
              <>
                {" · "}
                <span className="freshness" data-fresh={fresh}>
                  {label}
                </span>
              </>
            )}
          </p>
        </>
      ) : (
        <p className="field-note card-empty">
          {empty ? "Add Benchmark Cases to it before measuring." : "This Workflow hasn't been measured on it yet."}
        </p>
      )}
      <p className="card-actions">
        <button
          type="button"
          className="primary"
          disabled={empty}
          title={empty ? "Add a Benchmark Case first." : undefined}
          onClick={() => actions.onMeasure(benchmark.id)}
        >
          {latest ? "Measure again" : "Measure"}
        </button>
        {latest && (
          <button type="button" onClick={() => actions.onOpenRun(latest.id)}>
            Open report
          </button>
        )}
        {latest && previous && latest.status === "finished" && (
          <button type="button" onClick={() => actions.onCompare(latest.id)}>
            Compare with previous
          </button>
        )}
      </p>
    </li>
  );
}

export function BenchmarkOverview({
  workflowId,
  workflowName,
  benchmarks,
  error,
  runs,
  hash,
  dirty,
  actions,
}: {
  workflowId: string;
  workflowName: string;
  /** Undefined until they have arrived. */
  benchmarks?: BenchmarkSummary[];
  error?: string;
  runs: readonly BenchmarkRunRecord[];
  /** The hash of the Workflow's Setup as its files are now, once known. */
  hash?: string;
  dirty: boolean;
  actions: OverviewActions;
}) {
  // Those it was measured on first, the most recently measured first.
  const sorted = [...(benchmarks ?? [])].sort((a, b) => {
    const at = (id: string) => latestOf(runs, workflowId, id)?.startedAt ?? "";
    return at(b.id).localeCompare(at(a.id)) || a.name.localeCompare(b.name);
  });
  return (
    <section className="benchmark-overview" aria-label="Overview">
      <h2>How {workflowName} measures up</h2>
      <p className="field-note">
        Measure it on a Benchmark, change it in Builder mode, then measure it again: Compare tells you whether the
        change made it better.
      </p>
      {dirty && (
        <p role="status" className="callout">
          {workflowName} has unsaved edits in Builder mode. A Benchmark Run measures the files on disk, so Measure saves
          them first.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {benchmarks?.length === 0 ? (
        <div className="card-empty-state" role="status">
          <p>
            No Benchmarks yet. A Benchmark is a set of fixed problems, its Benchmark Cases, each with a Grader that says
            whether a result is right. Measuring runs the Workflow on each of them several times.
          </p>
          <button type="button" className="primary" onClick={actions.onNewBenchmark}>
            New Benchmark
          </button>
        </div>
      ) : (
        <ul className="benchmark-cards">
          {sorted.map((b) => (
            <BenchmarkCard
              key={b.id}
              benchmark={b}
              runs={runs}
              workflowId={workflowId}
              hash={hash}
              dirty={dirty}
              actions={actions}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
