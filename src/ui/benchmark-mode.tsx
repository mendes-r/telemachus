/**
 * Benchmark mode: an overview of how the open Workflow measures up on each Benchmark; a Benchmark's page, to keep its
 * Benchmark Cases; and the reports of Benchmark Runs and Comparisons. The dock lists all of them.
 */
import { useEffect, useState } from "react";
import type { BenchmarkDraft, Commit, StoredComparison, WorkflowEntry } from "../engine/index.js";
import { ActionBar } from "./action-bar.js";
import { api } from "./api.js";
import { runsOfWorkflow } from "./benchmark-bands-model.js";
import { BenchmarkComparisons } from "./benchmark-comparisons.js";
import { BenchmarkHistory } from "./benchmark-history.js";
import { BenchmarkOverview } from "./benchmark-overview.js";
import { previousOf } from "./benchmark-overview-model.js";
import { BenchmarkPage, CasePanel } from "./benchmark-page.js";
import { BenchmarkReport } from "./benchmark-report.js";
import { setBenchmarkView, OVERVIEW, useBenchmarkView, type BenchmarkView } from "./benchmark-view.js";
import { Benchmarks } from "./benchmarks.js";
import { ComparisonReport } from "./comparison-report.js";
import { CompareSheet } from "./compare-sheet.js";
import { Dock } from "./dock.js";
import { MeasureSheet } from "./measure-sheet.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";
import { useBenchmarkRuns } from "./use-live-data.js";
import { WorkflowsBand } from "./workflows-band.js";

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const WorkflowsIcon = svgIcon("M3 4h7v6H3zM14 14h7v6h-7zM10 7h7v7");
const BenchmarksIcon = svgIcon("M4 4h16v5H4zM4 15h16v5H4z");
const HistoryIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const ComparisonsIcon = svgIcon("M4 5h7v14H4zM13 5h7v14h-7z");

type Band = "workflows" | "benchmarks" | "benchmark-runs" | "comparisons";

export function BenchmarkMode({
  workflows,
  loaded,
  openId,
  dirty,
  setupHash,
  onOpenWorkflow,
  onOpenRun,
  onSave,
}: {
  workflows: WorkflowEntry[];
  /** The Workspace's Workflows have arrived. */
  loaded: boolean;
  /** The Workflow open in every mode, or null. */
  openId: string | null;
  /** The open Workflow has edits that are not saved. */
  dirty: boolean;
  /** The hash of the open Workflow's Setup as its files are now, once known. */
  setupHash?: string;
  onOpenWorkflow(id: string): void;
  onOpenRun(runId: string): void;
  /** Saves the open Workflow, resolving to why it was refused, if it was. */
  onSave?(): Promise<string | undefined>;
}) {
  const runs = useBenchmarkRuns();
  const view = useBenchmarkView();
  const [band, setBand] = useState<Band | null>(null);
  const [creating, setCreating] = useState(false);
  /** The Measure sheet is open, on this Benchmark if one is given. */
  const [measuring, setMeasuring] = useState<{ benchmark?: string } | null>(null);
  /** The Compare sheet is open, with these Benchmark Runs preselected. */
  const [comparing, setComparing] = useState<{ ids?: string[] } | null>(null);
  // Read again when a Comparison is made (`benchmarksChanged`) and when the window is focused.
  const fetched = useFetched("comparisons", api.benchmarkRuns.comparisons).value ?? [];
  // Those made here show at once, before the list is read again.
  const [made, setMade] = useState<StoredComparison[]>([]);
  const comparisons = [...made.filter((m) => !fetched.some((c) => c.id === m.id)), ...fetched];
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  const benchmarkId = view.kind === "benchmark" ? view.id : "";
  const draft = useFetched<BenchmarkDraft | undefined>(`benchmark ${benchmarkId}`, () =>
    benchmarkId ? api.benchmarks.get(benchmarkId) : Promise.resolve(undefined),
  );
  const commits = useFetched<Commit[]>("commits", api.benchmarks.commits).value ?? [];

  const show = (next: BenchmarkView) => {
    setBenchmarkView(next);
    setBand(null);
    setComparing(null);
  };
  const openedRun = view.kind === "run" ? runs.find((r) => r.id === view.id) : undefined;
  const openedComparison = view.kind === "comparison" ? comparisons.find((c) => c.id === view.id) : undefined;
  const entry = workflows.find((w) => w.id === openId);
  const workflowName = entry?.workflow?.name ?? openId ?? undefined;
  const summary = benchmarks.value?.find((b) => b.id === benchmarkId);
  // A deleted Benchmark leaves its page: it can't be read any more. The list may not have a new one yet.
  const gone = view.kind === "benchmark" && !!draft.error;
  useEffect(() => {
    if (gone) setBenchmarkView(OVERVIEW);
  }, [gone]);
  const editing = view.kind === "benchmark" && view.editing ? (view.editing.case ?? "") : undefined;

  const measure = (benchmark?: string) => setMeasuring({ benchmark });
  const compareWithPrevious = (runId: string) => setComparing({ ids: [runId] });

  let main;
  if (view.kind === "run") {
    main = openedRun ? (
      <BenchmarkReport
        key={openedRun.id}
        run={openedRun}
        onOpenRun={onOpenRun}
        onCompare={previousOf(runs, openedRun) ? () => compareWithPrevious(openedRun.id) : undefined}
      />
    ) : (
      <p className="field-note" role="status">
        Loading the Benchmark Run…
      </p>
    );
  } else if (view.kind === "comparison") {
    main = openedComparison ? (
      <ComparisonReport key={openedComparison.id} comparison={openedComparison} />
    ) : (
      <p className="field-note" role="status">
        Loading the Comparison…
      </p>
    );
  } else if (view.kind === "benchmark") {
    main = draft.error ? (
      <p role="alert">{draft.error}</p>
    ) : draft.value ? (
      <BenchmarkPage
        benchmark={draft.value}
        uncommitted={summary?.uncommitted ?? []}
        commits={commits}
        editing={editing}
        onEdit={(caseId) => show({ kind: "benchmark", id: view.id, editing: { case: caseId } })}
      />
    ) : null;
  } else {
    main = openId ? (
      <BenchmarkOverview
        workflowId={openId}
        workflowName={workflowName ?? openId}
        benchmarks={benchmarks.value}
        error={benchmarks.error}
        runs={runs}
        hash={setupHash}
        dirty={dirty}
        actions={{
          onOpenBenchmark: (id) => show({ kind: "benchmark", id }),
          onOpenRun: (id) => show({ kind: "run", id }),
          onMeasure: measure,
          onCompare: compareWithPrevious,
          onNewBenchmark: () => {
            setCreating(true);
            setBand("benchmarks");
          },
        }}
      />
    ) : (
      <p className="field-note" role="status">
        No Workflow is open. Open one from the Workflows band to measure it. Benchmarks are under Benchmarks.
      </p>
    );
  }

  return (
    <div className="dock-layout">
      <Dock
        bands={[
          {
            id: "workflows",
            label: "Workflows",
            icon: WorkflowsIcon,
            panel: (
              <WorkflowsBand
                workflows={workflows}
                loaded={loaded}
                openId={openId}
                dirty={dirty}
                onOpen={(id) => {
                  onOpenWorkflow(id);
                  // Back to how the Workflow measures up.
                  show(OVERVIEW);
                }}
              />
            ),
          },
          {
            id: "benchmarks",
            label: "Benchmarks",
            icon: BenchmarksIcon,
            panel: (
              <Benchmarks
                openId={benchmarkId || undefined}
                creating={creating}
                onCreating={setCreating}
                onOpen={(id) => show({ kind: "benchmark", id })}
              />
            ),
          },
          {
            id: "benchmark-runs",
            label: "Benchmark Runs",
            icon: HistoryIcon,
            panel: (
              <BenchmarkHistory
                runs={runsOfWorkflow(runs, openId).map((r) => r.run)}
                openId={openedRun?.id}
                onOpen={(id) => show({ kind: "run", id })}
                onCompare={(ids) => setComparing({ ids })}
              />
            ),
          },
          {
            id: "comparisons",
            label: "Comparisons",
            icon: ComparisonsIcon,
            panel: (
              <BenchmarkComparisons
                comparisons={comparisons}
                openId={openedComparison?.id}
                onOpen={(id) => show({ kind: "comparison", id })}
              />
            ),
          },
        ]}
        openId={band}
        onChange={setBand}
      />
      <section className="dock-content benchmark-view" aria-label="Benchmark view">
        <ActionBar label="Benchmark actions" title={workflowName ?? "No Workflow open"}>
          {view.kind !== "overview" && (
            <button type="button" className="action-pill quiet" onClick={() => show(OVERVIEW)}>
              <span aria-hidden="true">‹ </span>Overview
            </button>
          )}
          {openId && (
            <button
              type="button"
              className="action-pill"
              onClick={() => measure(view.kind === "benchmark" ? view.id : openedRun?.benchmark)}
            >
              Measure
            </button>
          )}
          {openId && (
            <button type="button" className="action-pill" onClick={() => setComparing({})}>
              Compare
            </button>
          )}
        </ActionBar>
        <div className="benchmark-main">{main}</div>
      </section>
      {draft.value && editing !== undefined && (
        <CasePanel
          benchmark={draft.value}
          caseId={editing}
          commits={commits}
          onClose={() => show({ kind: "benchmark", id: draft.value!.id })}
        />
      )}
      {measuring && openId && (
        <MeasureSheet
          workflowId={openId}
          benchmarkId={measuring.benchmark}
          dirty={dirty}
          onSave={onSave}
          onClose={() => setMeasuring(null)}
          onStarted={(id) => {
            setMeasuring(null);
            show({ kind: "run", id });
          }}
        />
      )}
      {comparing && (
        <CompareSheet
          workflowId={openId}
          preselected={comparing.ids}
          onCompared={(stored) => {
            setMade((was) => [stored, ...was]);
            benchmarksChanged();
            show({ kind: "comparison", id: stored.id });
          }}
          onClose={() => setComparing(null)}
        />
      )}
    </div>
  );
}
