// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredComparison } from "../../src/engine/index.js";
import { ComparisonReport } from "../../src/ui/comparison-report.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const canvases: { name: string; changed?: string[] }[] = [];
vi.mock("../../src/ui/editor/canvas.js", () => ({
  WorkflowCanvas: (props: { workflow: { name: string }; changedSteps?: string[] }) => {
    canvases.push({ name: props.workflow.name, changed: props.changedSteps });
    return null;
  },
}));
vi.mock("../../src/ui/editor/geometry.js", () => ({ withLayout: (w: unknown) => w }));

const setups: Record<string, unknown> = {
  one: { id: "w", valid: true, workflow: { name: "Before", steps: [{ id: "a", instruction: "x" }], transitions: [] } },
  two: { id: "w", valid: true, workflow: { name: "After", steps: [{ id: "a", instruction: "y" }], transitions: [] } },
};
const asked: string[] = [];
vi.mock("../../src/ui/api.js", () => ({
  api: {
    benchmarkRuns: {
      setupWorkflow: (id: string, side = "setup") => {
        asked.push(`${id} ${side}`);
        return Promise.resolve(setups[id === "old" ? (side === "baseline" ? "one" : "two") : id]);
      },
    },
  },
  errorMessage: String,
}));

const ref = (id: string, workflowId: string) => ({ id, workflowId, setup: id, startedAt: "2026-01-01T00:00:00Z" });
const comparison = (candidateWorkflow: string) =>
  ({
    id: "c",
    benchmark: "answers",
    baseline: ref("one", "w"),
    candidate: ref("two", candidateWorkflow),
    margin: 0.1,
    createdAt: "2026-01-02T00:00:00Z",
    excluded: [{ case: "x", reason: "case-changed" }],
    comparison: { cases: 3, verdict: "cant-tell", detectable: 0.5 },
  }) as StoredComparison;

async function show(c: StoredComparison) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () => createRoot(host).render(createElement(ComparisonReport, { comparison: c })));
  return host;
}
const toggle = async (host: HTMLElement) => {
  await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await act(async () => {});
};

beforeEach(() => {
  canvases.length = 0;
  asked.length = 0;
});

describe("Comparison report", () => {
  it("shows the verdict and the excluded Benchmark Cases, and no canvas until Show Workflows is on", async () => {
    const host = await show(comparison("w"));
    expect(host.textContent).toContain("Can't tell");
    expect(host.textContent).toContain("x");
    expect(host.textContent).toContain("Show Workflows");
    expect(canvases).toEqual([]);
  });

  it("splits into the two stored Setups and highlights changed Steps for the same Workflow", async () => {
    const host = await show(comparison("w"));
    await toggle(host);
    expect(canvases.slice(-2)).toEqual([
      { name: "Before", changed: ["a"] },
      { name: "After", changed: ["a"] },
    ]);
  });

  it("highlights nothing for Setups of different Workflows", async () => {
    const host = await show(comparison("other"));
    await toggle(host);
    expect(canvases.slice(-2).map((c) => c.changed)).toEqual([undefined, undefined]);
  });

  it("reads a legacy Comparison's two Setups from its one Benchmark Run, and says it is legacy", async () => {
    const legacy = { ...comparison("w"), id: "old", legacy: true } as StoredComparison;
    const host = await show(legacy);
    expect(host.textContent).toContain("legacy");
    await toggle(host);
    expect(asked.sort()).toEqual(["old baseline", "old candidate"]);
    expect(canvases.slice(-2).map((c) => c.name)).toEqual(["Before", "After"]);
  });
});
