// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MeasureSheet } from "../../src/ui/measure-sheet.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const measure = vi.fn();
const check = vi.fn();
const list = vi.fn();
vi.mock("../../src/ui/api.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/api.js")>()),
  api: {
    benchmarks: {
      list: () => list(),
      check: (...args: unknown[]) => check(...args),
      calibration: async () => ({ judges: [] }),
      commits: async () => [
        { commit: "abc1234567", parents: [], date: "2026-01-02T00:00:00Z", message: "Tighten the review" },
      ],
    },
    benchmarkRuns: { measure: (...args: unknown[]) => measure(...args) },
    performance: { get: async () => ({ runs: [], guards: [], workflows: [] }) },
    workflows: { versions: async () => [] },
  },
}));

const BENCHMARKS = [
  { id: "empty", name: "Empty", cases: [], uncommitted: [] },
  { id: "answers", name: "Answers", cases: [{ id: "a" }, { id: "b" }], uncommitted: [] },
  { id: "judged", name: "Judged", cases: [{ id: "c" }], uncommitted: [] },
];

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
    createRoot(host).render(createElement(MeasureSheet, { workflowId: "writer", onStarted, onClose, ...props })),
  );
  await flush();
  return { host, onStarted, onClose };
}

beforeEach(() => {
  list.mockReset().mockResolvedValue(BENCHMARKS);
  measure.mockReset().mockResolvedValue({ id: "run-1" });
  check.mockReset().mockResolvedValue({ cases: [], mismatches: [], uncommitted: {} });
});

describe("the Measure sheet", () => {
  it("shows the choices and what they run on one screen, skipping a Benchmark with no Cases", async () => {
    const { host } = await mount();
    const select = host.querySelector("select")!;
    expect(select.value).toBe("answers");
    expect(host.querySelector<HTMLOptionElement>("option[value=empty]")!.disabled).toBe(true);
    expect(host.textContent).toContain("10 Trials · 5 on each of 2 Benchmark Cases");
    expect(check).toHaveBeenCalledWith("answers", { setup: { workflowId: "writer" } }, false);
  });

  it("opens on the Benchmark it is given", async () => {
    const { host } = await mount({ benchmarkId: "judged" });
    expect(host.querySelector("select")!.value).toBe("judged");
  });

  it("closes on Escape, wherever focus is", async () => {
    const { onClose } = await mount();
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("says what of the Setup is not committed, and that its Benchmark Run is a draft", async () => {
    check.mockResolvedValue({ cases: [], mismatches: [], uncommitted: { setup: ["workflows/writer.yaml"] } });
    const { host } = await mount();
    expect(host.textContent).toContain("workflows/writer.yaml");
    expect(host.textContent).toContain("draft");
  });

  it("can't start on a Benchmark whose files are not committed, and says which", async () => {
    list.mockResolvedValue([{ ...BENCHMARKS[1], uncommitted: ["benchmarks/answers/cases/a.yaml"] }]);
    const { host } = await mount();
    expect(host.textContent).toContain("benchmarks/answers/cases/a.yaml");
    expect(button(host, "Start")!.disabled).toBe(true);
    expect(check).not.toHaveBeenCalled();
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
      expect.objectContaining({ benchmark: "answers", workflowId: "writer", k: 3, unconfined: false }),
    );
    expect(onStarted).toHaveBeenCalledWith("run-1");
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
    expect(check).toHaveBeenLastCalledWith("answers", { setup: { workflowId: "writer", commit: "abc1234567" } }, false);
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
});
