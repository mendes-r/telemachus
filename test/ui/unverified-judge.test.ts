// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { MeasurementRecord, StoredComparison } from "../../src/engine/index.js";
import { BenchmarkReport } from "../../src/ui/benchmark-report.js";
import { MeasurementsBand } from "../../src/ui/measurements-band.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../src/ui/api.js", () => ({ api: {}, errorMessage: String }));

const run = (id: string, startedAt: string, unverified: boolean) =>
  ({
    id,
    benchmark: "answers",
    measured: { workflowId: "flow" },
    status: "finished",
    startedAt,
    k: 1,
    concurrency: 1,
    trials: [],
    ...(unverified ? { unverifiedJudge: true } : {}),
  }) as unknown as MeasurementRecord;

const ref = (id: string, unverified: boolean) => ({
  id,
  workflowId: "flow",
  setup: id,
  startedAt: "2026-01-01",
  ...(unverified ? { unverifiedJudge: true as const } : {}),
});

async function show(element: ReactElement) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () => createRoot(host).render(element));
  return host;
}

const band = (unverified: boolean) =>
  show(
    createElement(MeasurementsBand, {
      measurements: [run("new", "2026-02-01", false), run("old", "2026-01-01", unverified)],
      comparisons: [
        {
          id: "c",
          benchmark: "answers",
          baseline: ref("old", unverified),
          candidate: ref("new", false),
          comparison: { verdict: "better" },
        } as StoredComparison,
      ],
      workflowId: "flow",
      workflowName: "Flow",
      freshness: { fresh: "current", label: "" },
      wide: false,
      onOpenMeasurement: () => {},
      onOpenComparison: () => {},
      onCompare: () => {},
      onDelete: async () => {},
      onDeleteAll: async () => {},
    }),
  );

describe("the unverified judge mark", () => {
  it("is on the Measurement in the list, and on a verdict that rests on it", async () => {
    const host = await band(true);
    const rows = [...host.querySelectorAll(".timeline-run")].map((r) => r.textContent);
    expect(rows[0]).not.toContain("unverified judge");
    expect(rows[1]).toContain("unverified judge");
    expect(host.querySelector(".timeline-between")!.textContent).toContain("unverified judge");
  });

  it("is absent from a list of verified Measurements", async () => {
    expect((await band(false)).textContent).not.toContain("unverified judge");
  });

  it("is at the head of the report", async () => {
    const host = await show(createElement(BenchmarkReport, { run: run("r", "2026-01-01", true), onOpenRun: () => {} }));
    expect(host.querySelector("header")!.textContent).toContain("unverified judge");
  });
});
