// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowEntry } from "../../src/engine/index.js";
import { BenchmarkMode } from "../../src/ui/benchmark-mode.js";
import { setBenchmarkView, WORKFLOW } from "../../src/ui/benchmark-view.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../src/ui/use-live-data.js", () => ({
  useMeasurements: () => [],
  useWorkflows: () => [],
  useLoadedWorkflows: () => [],
  useModelProfiles: () => [],
  useLoadedModelProfiles: () => ({ profiles: [] }),
}));
const drawn: string[] = [];
vi.mock("../../src/ui/editor/canvas.js", () => ({
  WorkflowCanvas: (props: { workflow: { name: string }; readOnly?: boolean }) => {
    drawn.push(`${props.workflow.name}${props.readOnly ? " read-only" : ""}`);
    return null;
  },
}));
vi.mock("../../src/ui/editor/geometry.js", () => ({ withLayout: (w: unknown) => w }));

const kase = (id: string) => ({ id, inputs: {}, hidden: [], problems: [], grader: { type: "command", run: "true" } });
let cases: ReturnType<typeof kase>[] = [];
vi.mock("../../src/ui/api.js", () => ({
  api: {
    measurements: { comparisons: () => Promise.resolve([]) },
    benchmarks: {
      caseView: () => Promise.resolve({ runs: [] }),
      list: () => Promise.resolve([{ id: "answer", cases: cases.map((c) => c.id) }]),
      get: (id: string) =>
        Promise.resolve({ id, judges: [], allowedHosts: [], allowedEnv: [], timeLimitMinutes: 30, cases }),
    },
    benchmarkBranch: { fetch: () => new Promise(() => {}) },
  },
  errorMessage: String,
}));

const answer = {
  id: "answer",
  valid: true,
  workflow: { name: "Answer", inputs: [], steps: [{ id: "a", instruction: "x" }], transitions: [] },
} as unknown as WorkflowEntry;

async function show(openId: string | null) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () =>
    createRoot(host).render(
      createElement(BenchmarkMode, { workflows: [answer], openId, dirty: false, onOpenRun: () => {} }),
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

const fullWidth = (host: HTMLElement) =>
  act(async () => {
    host.querySelector('[role="separator"]')!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });

beforeEach(() => {
  localStorage.clear();
  drawn.length = 0;
  cases = [];
  setBenchmarkView(WORKFLOW);
});

describe("Benchmark mode", () => {
  it("offers to open a Workflow when none is open", async () => {
    const host = await show(null);
    expect(host.textContent).toContain("No Workflow is open. Open one to measure it.");
    expect(drawn).toEqual([]);
  });

  it("draws the open Workflow read-only behind three bands, and can't measure it without a Benchmark Case", async () => {
    const host = await show("answer");
    expect(drawn).toContain("Answer read-only");
    const bands = [...host.querySelectorAll(".dock-band-label")].map((b) => b.textContent);
    expect(bands).toEqual(["Measurements", "Benchmark Cases", "Settings"]);
    expect(button(host, "Measure").disabled).toBe(true);
    expect(host.textContent).toContain("Answer has no Benchmark Cases yet, so it can't be measured.");
  });

  it("lists the Benchmark Cases in their band, as a table once it has the room", async () => {
    cases = [kase("forty-two")];
    const host = await show("answer");
    expect(button(host, "Measure").disabled).toBe(false);
    await click(button(host, "Benchmark Cases"));
    expect(host.querySelector('li[aria-label="Benchmark Case forty-two"]')).not.toBeNull();
    expect(host.querySelector(".case-table")).toBeNull();
    await fullWidth(host);
    expect(host.querySelector(".benchmark-layout.roomy .dock.full")).not.toBeNull();
    expect(host.querySelector('tr[aria-label="Benchmark Case forty-two"]')).not.toBeNull();
  });

  it("shows how each Case is graded in one line, in the list and the table", async () => {
    cases = [
      { ...kase("by-judge"), grader: { type: "judge", rubric: "It is complete.\nAnd short.", scale: "pass-fail" } },
      kase("by-command"),
      { ...kase("by-field"), grader: { type: "output-field", field: "verdict", equals: "ok" } },
    ] as typeof cases;
    const host = await show("answer");
    await click(button(host, "Benchmark Cases"));
    const line = (id: string, sel: string) =>
      host.querySelector(`${sel}[aria-label="Benchmark Case ${id}"] .case-criteria`);
    expect(line("by-judge", "li")?.textContent).toBe("It is complete.");
    expect(line("by-judge", "li")?.getAttribute("title")).toBe("It is complete.");
    expect(line("by-command", "li")?.textContent).toBe("true");
    expect(line("by-field", "li")?.textContent).toBe("verdict");
    await fullWidth(host);
    expect(line("by-judge", "tr")?.textContent).toBe("It is complete.");
    expect(line("by-command", "tr")?.textContent).toBe("true");
    expect(line("by-field", "tr")?.textContent).toBe("verdict");
  });

  it("opens a Case in the same band, in place of the list, and goes back to it", async () => {
    cases = [kase("forty-two"), kase("other")];
    const host = await show("answer");
    await click(button(host, "Benchmark Cases"));
    await click(host.querySelector<HTMLElement>('li[aria-label="Benchmark Case forty-two"] button')!);
    const band = host.querySelector('[aria-label="Benchmark Cases panel"]')!;
    expect(band.querySelector('[aria-label="Benchmark Case"] h2')?.textContent).toBe("forty-two");
    expect(band.querySelector(".benchmark-cases")).toBeNull();
    expect(host.querySelector(".feed-panel")).toBeNull();
    await click([...band.querySelectorAll("button")].find((b) => b.textContent?.includes("All Benchmark Cases"))!);
    expect(band.querySelector('li[aria-label="Benchmark Case other"]')).not.toBeNull();
  });

  it("says in Settings where a Case's criteria live", async () => {
    const host = await show("answer");
    await click(button(host, "Settings"));
    expect(host.textContent).toContain("Each Benchmark Case keeps its own criteria: open one to read or change them.");
  });

  it("keeps the Benchmark's settings in a band of their own", async () => {
    const host = await show("answer");
    await click(button(host, "Settings"));
    const forms = [...host.querySelectorAll(".dock-panel form")].map((f) => f.getAttribute("aria-label"));
    expect(forms).toContain("Trial Confinement");
  });
});
