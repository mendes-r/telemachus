/**
 * Benchmark mode: the open Workflow, drawn read-only and faded, with three bands over it. Measurements lists how it was
 * measured and the verdicts between them, and opens their reports; Benchmark Cases keeps its Benchmark's Cases,
 * and opens one in place of the list;
 * Settings holds the Benchmark's judges, Simulated Operator and Trial Confinement. A band opens narrow and can take the
 * whole width; a report always does. Measure, beside the Workflow's name, is the one way to measure it.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { BenchmarkDraft, StoredComparison, WorkflowEntry } from "../engine/index.js";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { api } from "./api.js";
import { freshnessOf, latestOf, meanGradeOf, previousOf } from "./benchmark-overview-model.js";
import { BenchmarkCases, CasePanel } from "./benchmark-page.js";
import { BenchmarkReport } from "./benchmark-report.js";
import { MeasurementsBand } from "./measurements-band.js";
import { BenchmarkSettings } from "./benchmark-settings.js";
import { SharingNotice } from "./benchmark-sharing.js";
import { setBenchmarkView, useBenchmarkView, WORKFLOW, type BenchmarkView } from "./benchmark-view.js";
import { ComparisonReport } from "./comparison-report.js";
import { CompareSheet } from "./compare-sheet.js";
import { Dock } from "./dock.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import { MeasureSheet } from "./measure-sheet.js";
import { Notice } from "./notice.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";
import { useMeasurements } from "./use-live-data.js";
import { onWorkflowChosen, openWorkflowSwitcher } from "./workflow-switcher.js";

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const RunsIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const CasesIcon = svgIcon("M4 4h16v5H4zM4 15h16v5H4z");
const SettingsIcon = svgIcon("M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6");
/** A gauge: Measure, beside the Workflow's name as Start is in Run mode. */
const MeasureIcon = svgIcon("M4 18a8 8 0 1 1 16 0M12 18l4-6");
const WidenIcon = svgIcon("M4 12h16M14 6l6 6-6 6");
const NarrowIcon = svgIcon("M20 12H4M10 6l-6 6 6 6");

type Band = "runs" | "cases" | "settings";

/** The top of an open band: what it is showing, and the button that widens or narrows it. */
function BandHead({ wide, onWide, children }: { wide: boolean; onWide(wide: boolean): void; children?: ReactNode }) {
  return (
    <div className="band-head">
      {children}
      <button
        type="button"
        className="icon-only band-widen"
        aria-label={wide ? "Narrow the band" : "Use the full width"}
        title={wide ? "Narrow the band" : "Use the full width"}
        onClick={() => onWide(!wide)}
      >
        {wide ? NarrowIcon : WidenIcon}
      </button>
    </div>
  );
}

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
  const runs = useMeasurements();
  const view = useBenchmarkView();
  /** The band open while the view is the Workflow itself: Measurements' list, or Settings. */
  const [listBand, setListBand] = useState<Band | null>(null);
  /** The bands widened by hand. */
  const [widened, setWidened] = useState<ReadonlySet<Band>>(new Set());
  /** The Measure sheet is open. */
  const [measuring, setMeasuring] = useState(false);
  /** The Compare sheet is open, with these Measurements preselected. */
  const [comparing, setComparing] = useState<{ ids?: string[] } | null>(null);
  // Read again when a Comparison is made (`benchmarksChanged`) and when the window is focused.
  const fetched = useFetched("comparisons", api.measurements.comparisons).value ?? [];
  // Those made here show at once, before the list is read again.
  const [made, setMade] = useState<StoredComparison[]>([]);
  const comparisons = [...made.filter((m) => !fetched.some((c) => c.id === m.id)), ...fetched];
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  // A Workflow has one Benchmark, whose id is its own. Run mode may ask for another Workflow's Case.
  const benchmarkId = view.kind === "benchmark" ? view.id : (openId ?? "");
  const draft = useFetched<BenchmarkDraft | undefined>(`benchmark ${benchmarkId}`, () =>
    benchmarkId ? api.benchmarks.get(benchmarkId) : Promise.resolve(undefined),
  );

  const show = (next: BenchmarkView) => {
    setBenchmarkView(next);
    setComparing(null);
  };
  // A Workflow chosen in the switcher, the open one too: back to the Workflow, every band closed.
  useEffect(
    () =>
      onWorkflowChosen(() => {
        setBenchmarkView(WORKFLOW);
        setListBand(null);
      }),
    [],
  );
  // A deleted Benchmark can't be read any more: its Cases close. The list may not have a new one yet.
  const gone = view.kind === "benchmark" && !!draft.error;
  useEffect(() => {
    if (gone) setBenchmarkView(WORKFLOW);
  }, [gone]);

  const reading = view.kind === "run" || view.kind === "comparison";
  // A report opens in the Measurements band, from here or from another mode: back from it, the band's list stays open.
  useEffect(() => {
    if (reading) setListBand("runs");
  }, [reading]);
  const band: Band | null = reading ? "runs" : view.kind === "benchmark" ? "cases" : listBand;
  const wide = band !== null && (reading || widened.has(band));
  const widen = (which: Band, on: boolean) =>
    setWidened((was) => {
      const next = new Set(was);
      if (on) next.add(which);
      else next.delete(which);
      return next;
    });
  const openBand = (next: Band | null) => {
    if (next === "cases" && openId) show({ kind: "benchmark", id: openId });
    else {
      show(WORKFLOW);
      setListBand(next);
    }
  };

  const entry = workflows.find((w) => w.id === openId);
  const workflowName = entry?.workflow?.name ?? openId ?? undefined;
  const pageEntry = workflows.find((w) => w.id === benchmarkId);
  const inputs = pageEntry?.workflow?.inputs ?? [];
  const editing = view.kind === "benchmark" ? view.editing?.case : undefined;
  const caseCount = benchmarks.value?.find((b) => b.id === openId)?.cases.length ?? 0;
  const latest = openId ? latestOf(runs, openId) : undefined;
  const freshness = freshnessOf(latest, setupHash, dirty);
  const openedRun = view.kind === "run" ? runs.find((r) => r.id === view.id) : undefined;
  const openedComparison = view.kind === "comparison" ? comparisons.find((c) => c.id === view.id) : undefined;

  if (!openId)
    return (
      <div className="dock-layout">
        <section className="dock-content benchmark-view" aria-label="Benchmark view">
          <SharingNotice />
          <p className="field-note benchmark-empty" role="status">
            No Workflow is open.{" "}
            <button type="button" className="link" onClick={() => openWorkflowSwitcher()}>
              Open one
            </button>{" "}
            to measure it.
          </p>
        </section>
      </div>
    );

  let runsBody;
  if (view.kind === "run")
    runsBody = openedRun ? (
      <BenchmarkReport
        key={openedRun.id}
        run={openedRun}
        onOpenRun={onOpenRun}
        onCompare={previousOf(runs, openedRun) ? () => setComparing({ ids: [openedRun.id] }) : undefined}
      />
    ) : (
      <p className="field-note" role="status">
        Loading the Measurement…
      </p>
    );
  else if (view.kind === "comparison")
    runsBody = openedComparison ? (
      <ComparisonReport key={openedComparison.id} comparison={openedComparison} />
    ) : (
      <p className="field-note" role="status">
        Loading the Comparison…
      </p>
    );
  else
    runsBody = (
      <MeasurementsBand
        measurements={runs}
        comparisons={comparisons}
        workflowId={openId}
        workflowName={workflows.find((w) => w.id === openId)?.workflow?.name ?? openId ?? ""}
        freshness={freshness}
        wide={wide}
        onOpenMeasurement={(id) => show({ kind: "run", id })}
        onOpenComparison={(id) => show({ kind: "comparison", id })}
        onCompare={(ids) => setComparing(ids ? { ids } : {})}
        onDelete={async (id) => {
          await api.measurements.remove(id);
          setMade((was) => was.filter((c) => c.baseline.id !== id && c.candidate.id !== id));
          benchmarksChanged();
        }}
        onDeleteAll={async () => {
          if (!openId) return;
          await api.measurements.removeAll(openId);
          setMade([]);
          benchmarksChanged();
        }}
      />
    );

  const benchmarkBody = (body: (benchmark: BenchmarkDraft) => ReactNode) =>
    draft.error ? <Notice level="error">{draft.error}</Notice> : draft.value ? body(draft.value) : null;

  return (
    <div className={`dock-layout benchmark-layout${wide ? " wide" : ""}`}>
      {entry?.workflow && (
        <div className="benchmark-backdrop" aria-hidden="true" inert>
          <WorkflowCanvas key={openId} workflow={withLayout(entry.workflow, entry.workflow.layout)} readOnly />
        </div>
      )}
      <Dock
        bands={[
          {
            id: "runs",
            label: "Measurements",
            icon: RunsIcon,
            panel: (
              <>
                <BandHead
                  wide={wide}
                  onWide={(on) => {
                    widen("runs", on);
                    if (!on && reading) show(WORKFLOW);
                  }}
                >
                  {reading && (
                    <button type="button" className="link" onClick={() => show(WORKFLOW)}>
                      <span aria-hidden="true">‹ </span>All Measurements
                    </button>
                  )}
                </BandHead>
                {runsBody}
              </>
            ),
          },
          {
            id: "cases",
            label: "Benchmark Cases",
            icon: CasesIcon,
            panel: (
              <>
                <BandHead wide={wide} onWide={(on) => widen("cases", on)}>
                  {editing !== undefined && (
                    <button type="button" className="link" onClick={() => show({ kind: "benchmark", id: benchmarkId })}>
                      <span aria-hidden="true">‹ </span>All Benchmark Cases
                    </button>
                  )}
                </BandHead>
                {benchmarkBody((benchmark) =>
                  editing !== undefined ? (
                    <CasePanel
                      key={editing}
                      benchmark={benchmark}
                      inputs={inputs}
                      caseId={editing}
                      onClose={() => show({ kind: "benchmark", id: benchmark.id })}
                    />
                  ) : (
                    <BenchmarkCases
                      benchmark={benchmark}
                      name={pageEntry?.workflow?.name ?? benchmark.id}
                      inputs={inputs}
                      wide={wide}
                      onEdit={(caseId) => show({ kind: "benchmark", id: benchmark.id, editing: { case: caseId } })}
                      onDeleted={() => show(WORKFLOW)}
                    />
                  ),
                )}
              </>
            ),
          },
          {
            id: "settings",
            label: "Settings",
            icon: SettingsIcon,
            panel: (
              <>
                <BandHead wide={wide} onWide={(on) => widen("settings", on)} />
                {benchmarkBody((benchmark) => (
                  <BenchmarkSettings benchmark={benchmark} />
                ))}
              </>
            ),
          },
        ]}
        openId={band}
        onChange={openBand}
      />
      <section className="dock-content benchmark-view" aria-label="Benchmark view">
        <ActionBar label="Benchmark actions" title={workflowName ?? openId}>
          <ActionCircle
            className="measure"
            label="Measure"
            icon={MeasureIcon}
            onClick={() => setMeasuring(true)}
            disabled={caseCount === 0}
          />
          {latest && (
            <button type="button" className="action-pill quiet" onClick={() => openBand("runs")}>
              {latest.status === "running" ? "Being measured" : `${meanGradeOf(latest)} mean grade`}
            </button>
          )}
        </ActionBar>
        <SharingNotice />
        {benchmarks.value && caseCount === 0 && band === null && (
          <p className="field-note benchmark-empty" role="status">
            {workflowName} has no Benchmark Cases yet, so it can&apos;t be measured. A Benchmark Case is made from a
            Reference Run: in Run mode, start a Run as a Reference Run, and freeze it when it ends.
          </p>
        )}
      </section>
      {measuring && (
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
