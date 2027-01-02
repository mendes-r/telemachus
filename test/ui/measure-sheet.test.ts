// @vitest-environment jsdom
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MeasureSheet } from "../../src/ui/measure-sheet.js";
import { NoticeSign } from "../../src/ui/notice-sign.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const measure = vi.fn();
const check = vi.fn();
const list = vi.fn();
const calibration = vi.fn();
vi.mock("../../src/ui/api.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/api.js")>()),
  api: {
    benchmarks: {
      list: () => list(),
      check: (...args: unknown[]) => check(...args),
      calibration: () => calibration(),
      commits: async () => [
        { commit: "abc1234567", parents: [], date: "2026-01-02T00:00:00Z", message: "Tighten the review" },
      ],
    },
    measurements: { measure: (...args: unknown[]) => measure(...args) },
    performance: { get: async () => ({ runs: [], guards: [], workflows: [] }) },
    workflows: { versions: async () => [] },
  },
}));

const BENCHMARKS = [{ id: "writer", cases: ["a", "b"] }];

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const click = (host: HTMLElement, name: string) =>
  act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
  });
const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name);

async function mount(props: Partial<Parameters<typeof MeasureSheet>[0]> = {}) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  const onStarted = vi.fn();
  const onClose = vi.fn();
  await act(async () =>
    createRoot(host).render(
      // Its messages go to the Notice sign, as in the app.
      createElement(
        Fragment,
        null,
        createElement(MeasureSheet, { workflowId: "writer", onStarted, onClose, ...props }),
        createElement(NoticeSign),
      ),
    ),
  );
  await flush();
  return { host, onStarted, onClose };
}

beforeEach(() => {
  list.mockReset().mockResolvedValue(BENCHMARKS);
  measure.mockReset().mockResolvedValue({ id: "run-1" });
  calibration.mockReset().mockResolvedValue({ judges: [] });
  check.mockReset().mockResolvedValue({ cases: [], mismatches: [], excluded: [], uncommitted: [] });
});

describe("the Measure sheet", () => {
  it("shows the choices and what they run on one screen, for the Benchmark of the open Workflow", async () => {
    const { host } = await mount();
    expect(host.querySelector("select:not([aria-label='Setup from'])")).toBeNull();
    expect(host.textContent).toContain("10 Trials · 5 on each of 2 Benchmark Cases");
    expect(check).toHaveBeenCalledWith("writer", { workflowId: "writer" }, false);
  });

  it("can't start while the Workflow has no Benchmark Cases", async () => {
    list.mockResolvedValue([{ id: "writer", cases: [] }]);
    const { host } = await mount();
    expect(button(host, "Start")).toBeUndefined();
    expect(host.textContent).toContain("no Benchmark Case yet");
    expect(check).not.toHaveBeenCalled();
  });

  it("closes on Escape, wherever focus is", async () => {
    const { onClose } = await mount();
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("says what of the Setup is not committed, and that its Measurement is a draft", async () => {
    check.mockResolvedValue({
      cases: [],
      mismatches: [],
      excluded: [],
      uncommitted: ["workflows/writer.yaml"],
    });
    const { host } = await mount();
    expect(host.textContent).toContain("workflows/writer.yaml");
    expect(host.textContent).toContain("draft");
  });

  it("starts a measurement of the open Workflow and hands over its id", async () => {
    const { host, onStarted } = await mount();
    const trials = host.querySelector<HTMLInputElement>("input[type=number]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(trials, "3");
      trials.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(host, "Start");
    expect(measure).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: "writer", k: 3, unconfined: false, keepTrialRepositories: false }),
    );
    expect(onStarted).toHaveBeenCalledWith("run-1");
  });

  it("keeps only each Trial's summary unless Keep Trial detail is ticked", async () => {
    const { host } = await mount();
    const keep = [...host.querySelectorAll("label")].find((l) => l.textContent?.includes("Keep Trial detail"))!;
    await act(async () => keep.querySelector("input")!.click());
    await click(host, "Start");
    expect(measure).toHaveBeenLastCalledWith(expect.objectContaining({ keepTrialRepositories: true }));
  });

  it("offers the working copy or a commit as where the Setup comes from, and measures what is chosen", async () => {
    const onSave = vi.fn();
    const { host, onStarted } = await mount({ dirty: true, onSave });
    const source = host.querySelector<HTMLSelectElement>("select[aria-label='Setup from']")!;
    expect(source.value).toBe("");
    expect(source.options[0]!.textContent).toBe("Working copy");
    expect(source.options[1]!.textContent).toBe("abc1234 Tighten the review");

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(source, "abc1234567");
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    expect(check).toHaveBeenLastCalledWith("writer", { workflowId: "writer", commit: "abc1234567" }, false);
    // Unsaved edits are not what is measured, so they are neither saved nor mentioned.
    expect(host.textContent).not.toContain("unsaved edits");
    await click(host, "Start");
    expect(onSave).not.toHaveBeenCalled();
    expect(measure).toHaveBeenCalledWith(expect.objectContaining({ workflowId: "writer", commit: "abc1234567" }));
    expect(onStarted).toHaveBeenCalledWith("run-1");
  });

  it("saves unsaved edits before it starts", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { host, onStarted } = await mount({ dirty: true, onSave });
    expect(host.textContent).toContain("unsaved edits");
    await click(host, "Save and start");
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onStarted).toHaveBeenCalledWith("run-1");
  });

  it("starts nothing when the save is refused, and says why", async () => {
    const onSave = vi.fn().mockResolvedValue("Step a has no instruction");
    const { host } = await mount({ dirty: true, onSave });
    await click(host, "Save and start");
    expect(measure).not.toHaveBeenCalled();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Step a has no instruction");
  });

  it("shows why a start failed and stays open", async () => {
    measure.mockRejectedValue(new Error("Judge needs 30 labels"));
    const { host, onStarted } = await mount();
    await click(host, "Start");
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Judge needs 30 labels");
    expect(onStarted).not.toHaveBeenCalled();
  });

  const judged = () =>
    calibration.mockResolvedValue({
      thresholds: { minLabels: 30, minKappa: 0.4, trustedLabels: 100, trustedKappa: 0.6 },
      passes: 0,
      fails: 0,
      judges: [{ judge: { profile: "Grading", provider: "anthropic", model: "m" }, labels: 0, trust: "refused" }],
    });
  const box = (host: HTMLElement, name: string) =>
    [...host.querySelectorAll("label")].find((l) => l.textContent === name)!.querySelector("input")!;

  it("measures without requiring labels by default", async () => {
    judged();
    const { host } = await mount();
    expect(box(host, "Measure without requiring labels").checked).toBe(true);

    await click(host, "Start");

    expect(measure.mock.calls[0]![0]).not.toHaveProperty("allowUnverifiedJudge");
  });

  it("requires labels when unticked", async () => {
    judged();
    const { host } = await mount();

    await act(async () => box(host, "Measure without requiring labels").click());
    await click(host, "Start");

    expect(measure).toHaveBeenCalledWith(expect.objectContaining({ allowUnverifiedJudge: false }));
  });

  it("only collects results to label when that is ticked, which sets the other choice aside", async () => {
    judged();
    const { host } = await mount();

    await act(async () => box(host, "Only collect results to label").click());

    const without = box(host, "Measure without requiring labels");
    expect([without.checked, without.disabled]).toEqual([false, true]);
    await click(host, "Start");
    expect(measure).toHaveBeenCalledWith(expect.objectContaining({ collectLabels: true }));
  });
});
