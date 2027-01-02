// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BenchmarkResult } from "../../src/engine/index.js";
import { defaultPair, withCandidate } from "../../src/ui/compare-pairing.js";
import { CompareSheet } from "../../src/ui/compare-sheet.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const result = (id: string, benchmark: string, startedAt: string, workflowId = "flow"): BenchmarkResult =>
  ({ id, benchmark, startedAt, workflowId }) as BenchmarkResult;
// Newest first.
const results = [
  result("r4", "other", "2026-04-01"),
  result("r3", "b", "2026-03-01"),
  result("r2", "other", "2026-02-01"),
  result("r1", "b", "2026-01-01"),
];

const api = vi.hoisted(() => ({
  results: vi.fn(),
  compare: vi.fn(),
}));
vi.mock("../../src/ui/api.js", () => ({
  api: { measurements: api },
  errorMessage: (e: unknown) => String(e),
}));

describe("pairing", () => {
  it("preselects the newest and the previous of its Benchmark", () => {
    expect(defaultPair(results)).toEqual({ candidate: "r4", baseline: "r2" });
  });
  it("takes two ticked runs as older baseline and newer candidate", () => {
    expect(defaultPair(results, ["r3", "r1"])).toEqual({ baseline: "r1", candidate: "r3" });
  });
  it("does not pair ticked runs of different Benchmarks", () => {
    expect(defaultPair(results, ["r4", "r3"]).baseline).toBe("r2");
  });
  it("drops a baseline of another Benchmark when the candidate changes", () => {
    expect(withCandidate(results, "r2", "r3")).toEqual({ candidate: "r3", baseline: "r1" });
  });
});

describe("Compare sheet", () => {
  beforeEach(() => {
    api.results.mockReset().mockResolvedValue(results);
    api.compare.mockReset().mockResolvedValue({ id: "c1" });
    document.body.innerHTML = "";
  });

  async function open(onCompared = vi.fn()) {
    const host = document.createElement("div");
    document.body.append(host);
    const onClose = vi.fn();
    await act(async () =>
      createRoot(host).render(createElement(CompareSheet, { workflowId: "flow", onCompared, onClose })),
    );
    return { host, onCompared, onClose };
  }
  const select = (host: HTMLElement, label: string) =>
    [...host.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))!.querySelector("select")!;

  it("takes focus, and closes on Escape wherever focus is", async () => {
    const { host, onClose } = await open();
    expect(document.activeElement).toBe(host.querySelector("[role='dialog']"));
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("only says why when no two results can be paired", async () => {
    api.results.mockResolvedValue([results[0], results[1]]);
    const { host } = await open();
    expect(host.textContent).toContain("Measure it again on the same Benchmark");
    expect(host.querySelector("select")).toBeNull();
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Compare")).toBe(false);
  });

  it("offers only runs of the candidate's Benchmark as baseline", async () => {
    const { host } = await open();
    expect(select(host, "Candidate").value).toBe("r4");
    expect([...select(host, "Baseline").options].map((o) => o.value)).toEqual(["r2"]);
  });

  it("names a Measurement of an unverified judge as one", async () => {
    api.results.mockResolvedValue([{ ...results[1]!, unverifiedJudge: true }, results[3]]);
    const { host } = await open();
    expect(select(host, "Candidate").options[0]!.textContent).toContain("unverified judge");
    expect(select(host, "Baseline").options[0]!.textContent).not.toContain("unverified judge");
  });

  it("asks for the open Workflow's results, and every Workflow's with the switch", async () => {
    const { host } = await open();
    expect(api.results).toHaveBeenLastCalledWith("flow");
    await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    expect(api.results).toHaveBeenLastCalledWith(undefined);
  });

  it("stores the Margin and Guardrails with the Comparison", async () => {
    const { host, onCompared } = await open();
    const setValue = (input: HTMLInputElement, value: string) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const number = (name: string) =>
      [...host.querySelectorAll("label")].find((l) => l.textContent?.startsWith(name))!.querySelector("input")!;
    await act(async () => setValue(number("Margin"), "20"));
    await act(async () => setValue(number("At most % more cost"), "50"));
    await act(async () =>
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.compare).toHaveBeenCalledWith({
      baseline: "r2",
      candidate: "r4",
      margin: 0.2,
      guardrails: { cost: 0.5 },
    });
    expect(onCompared).toHaveBeenCalledWith({ id: "c1" });
  });
});
