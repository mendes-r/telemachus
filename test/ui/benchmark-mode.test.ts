// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { BenchmarkMode } from "../../src/ui/benchmark-mode.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../src/ui/use-live-data.js", () => ({
  useBenchmarkRuns: () => [],
  useWorkflows: () => [],
  useLoadedWorkflows: () => [],
}));

describe("Benchmark mode", () => {
  it("says to open a Workflow in Builder mode when none is open", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () =>
      createRoot(host).render(
        createElement(BenchmarkMode, {
          workflows: [],
          loaded: true,
          openId: null,
          dirty: false,
          onOpenWorkflow: () => {},
          onOpenRun: () => {},
        }),
      ),
    );
    expect(host.textContent).toContain("Open one from the Workflows band");
    expect(host.querySelector(".canvas")).toBeNull();
  });
});
