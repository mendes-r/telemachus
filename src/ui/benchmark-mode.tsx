/**
 * Benchmark mode: an overview of how the open Workflow measures up on its Benchmark; the Benchmark's page, to keep its
 * Benchmark Cases; and the reports of Benchmark Runs and Comparisons. The dock lists all of them.
 */
import { useEffect, useState } from "react";
import type { BenchmarkDraft, StoredComparison, WorkflowEntry } from "../engine/index.js";
import { ActionBar } from "./action-bar.js";
import { api } from "./api.js";
import { runsOfWorkflow } from "./benchmark-bands-model.js";
import { BenchmarkComparisons } from "./benchmark-comparisons.js";
import { BenchmarkHistory } from "./benchmark-history.js";
import { BenchmarkOverview } from "./benchmark-overview.js";
import { previousOf } from "./benchmark-overview-model.js";
import { BenchmarkPage, CasePanel } from "./benchmark-page.js";
import { SharingNotice } from "./benchmark-sharing.js";
import { BenchmarkReport } from "./benchmark-report.js";
import { setBenchmarkView, OVERVIEW, useBenchmarkView, type BenchmarkView } from "./benchmark-view.js";
import { Benchmarks } from "./benchmarks.js";
import { ComparisonReport } from "./comparison-report.js";
import { CompareSheet } from "./compare-sheet.js";
import { Dock } from "./dock.js";
import { MeasureSheet } from "./measure-sheet.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";
import { useBenchmarkRuns } from "./use-live-data.js";
import { Notice } from "./notice.js";
import { onWorkflowChosen, openWorkflowSwitcher } from "./workflow-switcher.js";

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const BenchmarksIcon = svgIcon("M4 4h16v5H4zM4 15h16v5H4z");
const HistoryIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const ComparisonsIcon = svgIcon("M4 5h7v14H4zM13 5h7v14h-7z");

type Band = "benchmarks" | "benchmark-runs" | "comparisons";

export function BenchmarkMode({
  workflows,
  openId,
  dirty,
  setupHash,
  onOpenRun,
  onSave,
}: {
  workflows: WorkflowEntry[];
  /** The Workflow open in every mode, or null. */
  openId: string | null;
  /** The open Workflow has edits that are not saved. */
  dirty: boolean;
  /** The hash of the open Workflow's Setup as its files are now, once known. */
  setupHash?: string;
  onOpenRun(runId: string): void;
  /** Saves the open Workflow, resolving to why it was refused, if it was. */
  onSave?(): Promise<string | undefined>;
}) {
  const runs = useBenchmarkRuns();
  const view = useBenchmarkView();
  const [band, setBand] = useState<Band | null>(null);
  /** The Measure sheet is open. */
  const [measuring, setMeasuring] = useState(false);
  /** The Compare sheet is open, with these Benchmark Runs preselected. */
  const [comparing, setComparing] = useState<{ ids?: string[] } | null>(null);
  // Read again when a Comparison is made (`benchmarksChanged`) and when the window is focused.
  const fetched = useFetched("comparisons", api.benchmarkRuns.comparisons).value ?? [];
  // Those made here show at once, before the list is read again.
  const [made, setMade] = useState<StoredComparison[]>([]);
  const comparisons = [...made.filter((m) => !fetched.some((c) => c.id === m.id)), ...fetched];
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  // A Workflow has one Benchmark, whose id is its own.
  const benchmarkId = view.kind === "benchmark" ? view.id : "";
  const draft = useFetched<BenchmarkDraft | undefined>(`benchmark ${benchmarkId}`, () =>
    benchmarkId ? api.benchmarks.get(benchmarkId) : Promise.resolve(undefined),
  );

  const show = (next: BenchmarkView) => {
    setBenchmarkView(next);
    setBand(null);
    setComparing(null);
  };
  // A Workflow chosen in the switcher, the open one too: back to how it measures up.
  // `show` is made anew on each render, from setters that never change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onWorkflowChosen(() => show(OVERVIEW)), []);
  const openedRun = view.kind === "run" ? runs.find((r) => r.id === view.id) : undefined;
  const openedComparison = view.kind === "comparison" ? comparisons.find((c) => c.id === view.id) : undefined;
  const entry = workflows.find((w) => w.id === openId);
  const workflowName = entry?.workflow?.name ?? openId ?? undefined;
  // The page may be of a Workflow other than the open one, when it was asked for from Run mode.
  const pageEntry = workflows.find((w) => w.id === benchmarkId);
  const inputs = pageEntry?.workflow?.inputs ?? [];
  // A deleted Benchmark leaves its page: it can't be read any more. The list may not have a new one yet.
  const gone = view.kind === "benchmark" && !!draft.error;
  useEffect(() => {
    if (gone) setBenchmarkView(OVERVIEW);
  }, [gone]);
  const editing = view.kind === "benchmark" ? view.editing?.case : undefined;

  const measure = () => setMeasuring(true);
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
      <Notice level="error">{draft.error}</Notice>
    ) : draft.value ? (
      <BenchmarkPage
        benchmark={draft.value}
        name={pageEntry?.workflow?.name ?? draft.value.id}
        inputs={inputs}
        editing={editing}
        onEdit={(caseId) => show({ kind: "benchmark", id: view.id, editing: { case: caseId } })}
        onDeleted={() => setBenchmarkView(OVERVIEW)}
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
        }}
      />
    ) : (
      <p className="field-note" role="status">
        No Workflow is open.{" "}
        <button type="button" className="link" onClick={() => openWorkflowSwitcher()}>
          Open one
        </button>{" "}
        to measure it.
      </p>
    );
  }

  return (
    <div className="dock-layout">
      <Dock
        bands={[
          {
            id: "benchmarks",
            label: "Benchmarks",
            icon: BenchmarksIcon,
            panel: (
              <Benchmarks
                workflowId={openId}
                {...(workflowName ? { workflowName } : {})}
                open={view.kind === "benchmark"}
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
            <button type="button" className="action-pill" onClick={measure}>
              Measure
            </button>
          )}
          {openId && (
            <button type="button" className="action-pill" onClick={() => setComparing({})}>
              Compare
            </button>
          )}
        </ActionBar>
        <SharingNotice />
        <div className="benchmark-main">{main}</div>
      </section>
      {draft.value && editing !== undefined && (
        <CasePanel
          benchmark={draft.value}
          inputs={inputs}
          caseId={editing}
          onClose={() => show({ kind: "benchmark", id: draft.value!.id })}
        />
      )}
      {measuring && openId && (
        <MeasureSheet
          workflowId={openId}
          dirty={dirty}
          onSave={onSave}
          onClose={() => setMeasuring(false)}
          onStarted={(id) => {
            setMeasuring(false);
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
