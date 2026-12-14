/** Benchmark mode: the dock to choose and start Benchmark Runs, and the report of the open one. */
import { useState } from "react";
import { BenchmarkHistory } from "./benchmark-history.js";
import { BenchmarkReport } from "./benchmark-report.js";
import { BenchmarksBand } from "./benchmarks-band.js";
import { Dock } from "./dock.js";
import { NewBenchmarkRun } from "./new-benchmark-run.js";
import { useBenchmarkRuns } from "./use-live-data.js";

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const BenchmarksIcon = svgIcon("M4 4h16v5H4zM4 15h16v5H4z");
const HistoryIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const NewIcon = svgIcon("M12 5v14M5 12h14");

type Band = "benchmarks" | "benchmark-runs" | "new-benchmark-run";

export function BenchmarkMode({ onOpenRun }: { onOpenRun(runId: string): void }) {
  const runs = useBenchmarkRuns();
  const [band, setBand] = useState<Band | null>(null);
  const [openedId, setOpenedId] = useState<string | null>(null);
  // The newest until another is opened.
  const opened = openedId ? runs.find((r) => r.id === openedId) : runs[0];
  const open = (id: string) => {
    setOpenedId(id);
    setBand(null);
  };

  return (
    <div className="dock-layout">
      <Dock
        bands={[
          { id: "benchmarks", label: "Benchmarks", icon: BenchmarksIcon, panel: <BenchmarksBand /> },
          {
            id: "benchmark-runs",
            label: "Benchmark Runs",
            icon: HistoryIcon,
            panel: <BenchmarkHistory runs={runs} openId={opened?.id} onOpen={open} />,
          },
          {
            id: "new-benchmark-run",
            label: "New Benchmark Run",
            icon: NewIcon,
            panel: <NewBenchmarkRun onStarted={open} />,
          },
        ]}
        openId={band}
        onChange={setBand}
      />
      <div className="dock-content">
        {opened ? (
          <BenchmarkReport key={opened.id} run={opened} onOpenRun={onOpenRun} />
        ) : (
          <p>Start a Benchmark Run to compare two Workflow Versions.</p>
        )}
      </div>
    </div>
  );
}
