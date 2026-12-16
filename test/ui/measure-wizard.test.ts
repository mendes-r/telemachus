// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MeasureWizard } from "../../src/ui/measure-wizard.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const measure = vi.fn();
const check = vi.fn();
vi.mock("../../src/ui/api.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/api.js")>()),
  api: {
    benchmarks: {
      list: async () => [
        { id: "answers", name: "Answers", cases: [{ id: "a" }, { id: "b" }], uncommitted: [] },
        { id: "judged", name: "Judged", cases: [{ id: "c" }], uncommitted: [] },
      ],
      check: (...args: unknown[]) => check(...args),
      calibration: async () => ({ judges: [] }),
    },
    benchmarkRuns: { measure: (...args: unknown[]) => measure(...args) },
    performance: { get: async () => ({ runs: [], guards: [], workflows: [] }) },
    workflows: { versions: async () => [] },
  },
}));

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const click = (host: HTMLElement, name: string) =>
  act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
  });

async function mount(onStarted = vi.fn(), onClose = vi.fn()) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () =>
    createRoot(host).render(createElement(MeasureWizard, { workflowId: "writer", onStarted, onClose })),
  );
  await flush();
  return { host, onStarted, onClose };
}

beforeEach(() => {
  measure.mockReset().mockResolvedValue({ id: "run-1" });
  check.mockReset().mockResolvedValue({ cases: [], mismatches: [], uncommitted: {} });
});

describe("the Measure wizard", () => {
  it("goes Next and Back through Benchmark, Effort and Review", async () => {
    const { host } = await mount();
    const step = () => host.querySelector("[aria-current='step']")?.textContent;
    expect(step()).toBe("Benchmark");
    await click(host, "Next");
    expect(step()).toBe("Effort");
    await click(host, "Next");
    expect(step()).toBe("Review");
    await click(host, "Back");
    expect(step()).toBe("Effort");
  });

  it("closes on Escape", async () => {
    const { host, onClose } = await mount();
    await act(async () => {
      host
        .querySelector("[role='dialog']")!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("notes on Review what of the Setup is not committed", async () => {
    check.mockResolvedValue({ cases: [], mismatches: [], uncommitted: { setup: ["workflows/writer.yaml"] } });
    const { host } = await mount();
    await click(host, "Next");
    await click(host, "Next");
    await flush();
    expect(host.textContent).toContain("workflows/writer.yaml");
    expect(host.textContent).toContain("draft");
    expect(check).toHaveBeenCalledWith("answers", { setup: { workflowId: "writer" } }, false);
  });

  it("starts a measurement of the open Workflow and hands over its id", async () => {
    const { host, onStarted } = await mount();
    await click(host, "Next");
    const trials = host.querySelector<HTMLInputElement>("input[type=number]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(trials, "3");
      trials.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(host, "Next");
    await click(host, "Start");
    expect(measure).toHaveBeenCalledWith(
      expect.objectContaining({ benchmark: "answers", workflowId: "writer", k: 3, unconfined: false }),
    );
    expect(onStarted).toHaveBeenCalledWith("run-1");
  });

  it("shows why a start failed and stays open", async () => {
    measure.mockRejectedValue(new Error("Judge needs 30 labels"));
    const { host, onStarted } = await mount();
    await click(host, "Next");
    await click(host, "Next");
    await click(host, "Start");
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Judge needs 30 labels");
    expect(onStarted).not.toHaveBeenCalled();
  });
});
