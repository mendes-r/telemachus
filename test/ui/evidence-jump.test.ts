// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunPanel, type PickedStep } from "../../src/ui/run-panel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
/** What was scrolled into view, the latest last. */
let scrolledTo: Element[];
beforeEach(() => {
  scrolledTo = [];
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this);
  };
  (globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s };
  host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const call = (tool: string): RunEvent => ({ type: "tool-call", step: "a", tool, args: {}, result: `${tool} said` });
const RUN: RunEvent[] = [
  { type: "step-started", step: "a" }, // 0
  { type: "turn", step: "a", turn: 1 }, // 1
  call("x"), // 2
  call("y"), // 3
  call("z"), // 4
  { type: "step-output", step: "a", output: "The plan." }, // 5
  { type: "step-started", step: "b" }, // 6
  { type: "step-output", step: "b", output: "Built." }, // 7
  { type: "run-finished", status: "succeeded" }, // 8
];
const show = (picked: PickedStep | null, shown = true) =>
  act(() => root.render(createElement(RunPanel, { model: reduceRun(RUN), picked, shown, actions: {} as never })));
const marked = () => host.querySelector<HTMLElement>(".feed-evidence");

it("opens the visit and the fold an event is in, marks it, and takes the focus there", () => {
  show(null);
  expect(host.textContent).not.toContain("y said");
  show({ step: "a", event: 3 });
  expect(marked()!.textContent).toContain("Evidence");
  expect(marked()!.textContent).toContain("y said");
  expect(marked()!.querySelector("details")!.open).toBe(true);
  expect(marked()!.textContent).not.toContain("z said");
  expect(document.activeElement).toBe(marked());
  expect(scrolledTo.at(-1)).toBe(marked());
});

it("goes there again when the same evidence is followed again", () => {
  show(null);
  show({ step: "a", event: 5 });
  const output = () => marked()!.querySelector("details")!;
  expect(marked()!.textContent).toContain("The plan.");
  output().open = false;
  act(() => host.querySelector<HTMLElement>("button")!.focus());
  scrolledTo = [];
  show({ step: "a", event: 5 });
  expect(output().open).toBe(true);
  expect(document.activeElement).toBe(marked());
  expect(scrolledTo).toEqual([marked()]);
});

it("marks the visit for an event that has nothing to show, and nothing once another is picked", () => {
  show(null);
  show({ step: "a", event: 0 });
  expect(marked()!.closest("li")!.dataset["key"]).toBe("a:1");
  expect(marked()!.textContent).toContain("this visit");
  show({ step: "b" });
  expect(marked()).toBeNull();
});

it("goes there once the panel is in view, and doesn't take the focus again on a later return", () => {
  show(null, false);
  const picked = { step: "a", event: 4 };
  show(picked, false);
  expect(document.activeElement).toBe(document.body);
  show(picked);
  expect(document.activeElement).toBe(marked());
  act(() => marked()!.blur());
  show(picked, false);
  show(picked);
  expect(document.activeElement).toBe(document.body);
});

it("leaves the focus where it is when the band is opened again on evidence followed before", () => {
  show({ step: "a", event: 4 });
  expect(marked()).not.toBeNull();
  expect(document.activeElement).toBe(document.body);
});
