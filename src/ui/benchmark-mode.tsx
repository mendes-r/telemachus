/** Benchmark mode: the open Workflow's canvas, the dock to choose and start Benchmark Runs, and the report of the open one. */
import { useState } from "react";
import type { StoredComparison, WorkflowEntry } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { ActionBar } from "./action-bar.js";
import { api } from "./api.js";
import { runsOfWorkflow } from "./benchmark-bands-model.js";
import { BenchmarkComparisons } from "./benchmark-comparisons.js";
import { BenchmarkHistory } from "./benchmark-history.js";
import { BenchmarkReport } from "./benchmark-report.js";
import { Benchmarks } from "./benchmarks.js";
import { ComparisonReport } from "./comparison-report.js";
import { CompareSheet } from "./compare-sheet.js";
import { Dock } from "./dock.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";
import { MeasureWizard } from "./measure-wizard.js";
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
  openLayout,
  dirty,
  onOpenWorkflow,
  onOpenRun,
}: {
  workflows: WorkflowEntry[];
  /** The Workspace's Workflows have arrived. */
  loaded: boolean;
  /** The Workflow open in every mode, or null. */
  openId: string | null;
  /** Where Builder mode has its Steps, saved or not. */
  openLayout?: Workflow["layout"];
  /** The open Workflow has edits that are not saved. */
  dirty: boolean;
  onOpenWorkflow(id: string): void;
  onOpenRun(runId: string): void;
}) {
  const runs = useBenchmarkRuns();
  const [band, setBand] = useState<Band | null>(null);
  const [measuring, setMeasuring] = useState(false);
  /** The Compare sheet is open, with these Benchmark Runs preselected. */
  const [comparing, setComparing] = useState<{ ids?: string[] } | null>(null);
  const [openedId, setOpenedId] = useState<string | null>(null);
  // Read again when a Comparison is made (`benchmarksChanged`) and when the window is focused.
  const fetched = useFetched("comparisons", api.benchmarkRuns.comparisons).value ?? [];
  // Those made here show at once, before the list is read again.
  const [made, setMade] = useState<StoredComparison[]>([]);
  const comparisons = [...made.filter((m) => !fetched.some((c) => c.id === m.id)), ...fetched];
  // None until one is opened: with none, the main view is the open Workflow.
  const openedComparison = openedId ? comparisons.find((c) => c.id === openedId) : undefined;
  const opened = openedId ? runs.find((r) => r.id === openedId) : undefined;
  const reporting = !!(opened ?? openedComparison);
  const open = (id: string) => {
    setOpenedId(id);
    setBand(null);
  };
  const entry = workflows.find((w) => w.id === openId);
  const shown = entry?.workflow && withLayout(entry.workflow, entry.id === openId ? openLayout : undefined);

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
                  // Back to the Workflow itself.
                  setOpenedId(null);
                }}
              />
            ),
          },
          { id: "benchmarks", label: "Benchmarks", icon: BenchmarksIcon, panel: <Benchmarks /> },
          {
            id: "benchmark-runs",
            label: "Benchmark Runs",
            icon: HistoryIcon,
            panel: (
              <BenchmarkHistory
                runs={runsOfWorkflow(runs, openId).map((r) => r.run)}
                openId={opened?.id}
                onOpen={open}
                onCompare={(ids) => setComparing({ ids })}
              />
            ),
          },
          {
            id: "comparisons",
            label: "Comparisons",
            icon: ComparisonsIcon,
            panel: <BenchmarkComparisons comparisons={comparisons} openId={openedId ?? undefined} onOpen={open} />,
          },
        ]}
        openId={band}
        onChange={setBand}
      />
      <div className="dock-content">
        {openedComparison ? (
          <ComparisonReport key={openedComparison.id} comparison={openedComparison} />
        ) : opened ? (
          <BenchmarkReport key={opened.id} run={opened} onOpenRun={onOpenRun} />
        ) : (
          <section aria-label="Benchmark view">
            {entry && shown ? (
              <>
                <WorkflowCanvas key={entry.id} workflow={shown} readOnly />
                <ActionBar label="Benchmark actions" title={shown.name}>
                  <button type="button" className="action-pill" onClick={() => setMeasuring(true)}>
                    Measure
                  </button>
                  <button type="button" className="action-pill" onClick={() => setComparing({})}>
                    Compare
                  </button>
                </ActionBar>
              </>
            ) : (
              <p className="field-note" role="status">
                {entry
                  ? `${entry.id} can't be shown. Fix it in Builder mode.`
                  : "No Workflow is open. Open one from the Workflows band to measure it."}
              </p>
            )}
          </section>
        )}
      </div>
      {measuring && openId && (
        <MeasureWizard
          workflowId={openId}
          onClose={() => setMeasuring(false)}
          onStarted={(id) => {
            setMeasuring(false);
            open(id);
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
            setComparing(null);
            open(stored.id);
          }}
          onClose={() => setComparing(null)}
        />
      )}
      {/* Builder mode has the Guide's tab here. Keeping its width means the graph does not move on a mode switch. */}
      {!reporting && <div className="side-panel hidden" aria-hidden="true" />}
    </div>
  );
}
