// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeasurementRecord, StoredComparison, WorkflowEntry } from "../../src/engine/index.js";
import { BenchmarkMode } from "../../src/ui/benchmark-mode.js";
import { setBenchmarkView, WORKFLOW } from "../../src/ui/benchmark-view.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let runs: MeasurementRecord[] = [];
let comparisons: StoredComparison[] = [];
const removed: string[] = [];
vi.mock("../../src/ui/use-live-data.js", () => ({
  useMeasurements: () => runs,
  useWorkflows: () => [],
  useLoadedWorkflows: () => [],
  useModelProfiles: () => [],
  useLoadedModelProfiles: () => ({ profiles: [] }),
}));
vi.mock("../../src/ui/editor/canvas.js", () => ({ WorkflowCanvas: () => null }));
vi.mock("../../src/ui/editor/geometry.js", () => ({ withLayout: (w: unknown) => w }));
vi.mock("../../src/ui/api.js", () => ({
  api: {
    measurements: {
      comparisons: () => Promise.resolve(comparisons),
      remove: (id: string) => {
        removed.push(id);
        runs = runs.filter((r) => r.id !== id);
        comparisons = comparisons.filter((c) => c.baseline.id !== id && c.candidate.id !== id);
        return Promise.resolve({ comparisons: [] });
      },
    },
    benchmarks: {
      list: () => Promise.resolve([{ id: "answer", cases: ["a"] }]),
      get: (id: string) =>
        Promise.resolve({ id, judges: [], allowedHosts: [], allowedEnv: [], timeLimitMinutes: 30, cases: [] }),
    },
    benchmarkBranch: { fetch: () => new Promise(() => {}) },
  },
  errorMessage: String,
}));

const run = (id: string, startedAt: string, status: string, version: string, grade = 1) =>
  ({
    id,
    benchmark: "answer",
    startedAt,
    status,
    k: 1,
    trials: [{ grade }],
    measured: { workflowId: "answer", version },
  }) as unknown as MeasurementRecord;
const comparison = (id: string, baseline: string, candidate: string) =>
  ({
    id,
    benchmark: "answer",
    createdAt: "2026-01-05T00:00:00Z",
    baseline: { id: baseline, workflowId: "answer", version: `${baseline}0000000` },
    candidate: { id: candidate, workflowId: "answer", version: `${candidate}0000000` },
    comparison: { verdict: "better" },
  }) as unknown as StoredComparison;

const answer = {
  id: "answer",
  valid: true,
  workflow: { name: "Answer", inputs: [], steps: [{ id: "a", instruction: "x" }], transitions: [] },
} as unknown as WorkflowEntry;

async function show() {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () =>
    createRoot(host).render(
      createElement(BenchmarkMode, { workflows: [answer], openId: "answer", dirty: false, onOpenRun: () => {} }),
    ),
  );
  await act(async () => {});
  return host;
}
const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await act(async () => {});
};

beforeEach(() => {
  removed.length = 0;
  setBenchmarkView(WORKFLOW);
  runs = [
    run("old", "2026-01-01T00:00:00Z", "finished", "aaa1111", 0.5),
    run("mid", "2026-01-02T00:00:00Z", "finished", "bbb2222"),
    run("new", "2026-01-03T00:00:00Z", "running", "ccc3333"),
  ];
  comparisons = [comparison("c1", "old", "mid")];
});

describe("deleting a Measurement", () => {
  it("offers Delete on finished Measurements, and not while one is measuring", async () => {
    const host = await show();
    await click(button(host, "Measurements"));
    const deletes = [...host.querySelectorAll<HTMLButtonElement>(".run-timeline li > .timeline-delete")];
    expect(deletes.map((b) => [b.textContent, b.disabled])).toEqual([
      ["Delete", true],
      ["Delete", false],
      ["Delete", false],
    ]);
    expect(deletes[0]!.title).toBe("Stop it before deleting it");
  });

  it("names the Comparisons that go with it, and deletes it once confirmed", async () => {
    const host = await show();
    await click(button(host, "Measurements"));
    await click(host.querySelectorAll<HTMLButtonElement>(".run-timeline .timeline-delete")[1]!);
    const confirm = host.querySelector('[role="group"][aria-label="Confirm delete"]')!;
    expect(confirm.textContent).toContain("Comparison");
    expect(confirm.textContent).toContain("answer: answer at old0000 against answer at mid0000");
    expect(confirm.textContent).toContain("deleted with it");
    // Cancelling changes nothing.
    await click(button(confirm as HTMLElement, "Cancel"));
    expect(removed).toEqual([]);
    await click(host.querySelectorAll<HTMLButtonElement>(".run-timeline .timeline-delete")[1]!);
    await click(button(host.querySelector('[role="group"]') as HTMLElement, "Delete"));
    expect(removed).toEqual(["mid"]);
  });

  it("says no Comparison uses a Measurement that none uses", async () => {
    comparisons = [];
    const host = await show();
    await click(button(host, "Measurements"));
    await click(host.querySelectorAll<HTMLButtonElement>(".run-timeline .timeline-delete")[1]!);
    expect(host.querySelector('[role="group"]')!.textContent).toContain("No Comparison uses it");
  });

  it("falls back to the newest remaining Measurement in the overview", async () => {
    runs = [
      run("old", "2026-01-01T00:00:00Z", "finished", "aaa1111", 0.5),
      run("new", "2026-01-03T00:00:00Z", "finished", "ccc3333", 1),
    ];
    comparisons = [];
    const host = await show();
    const pill = () => host.querySelector(".action-pill")?.textContent;
    expect(pill()).toBe("100% mean grade");
    await click(button(host, "Measurements"));
    await click(host.querySelectorAll<HTMLButtonElement>(".run-timeline .timeline-delete")[0]!);
    await click(button(host.querySelector('[role="group"]') as HTMLElement, "Delete"));
    expect([...host.querySelectorAll(".run-timeline strong")].map((s) => s.textContent)).toEqual(["at aaa1111"]);
    expect(pill()).toBe("50% mean grade");
  });
});
