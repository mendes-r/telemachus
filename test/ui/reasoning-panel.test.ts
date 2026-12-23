// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunPanel } from "../../src/ui/run-panel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const started: RunEvent = { type: "step-started", step: "a" };
const thinks = (text: string): RunEvent => ({ type: "reasoning", step: "a", text });
const says = (text: string): RunEvent => ({ type: "activity", step: "a", text });
const turn: RunEvent = { type: "turn", step: "a", turn: 2 };

const show = (...events: RunEvent[]) =>
  act(() =>
    root.render(
      createElement(RunPanel, { model: reduceRun([started, ...events]), picked: null, actions: {} as never }),
    ),
  );
/** Each block of reasoning: its text while it is open, and null while it is one line. */
const blocks = () =>
  [...host.querySelectorAll<HTMLDetailsElement>("details")]
    .filter((d) => d.querySelector("summary")!.textContent === "Reasoning")
    .map((d) => (d.open ? d.querySelector("summary")!.nextElementSibling!.textContent.trim() : null));
const press = (n: number) =>
  act(() => [...host.querySelectorAll("summary")].filter((s) => s.textContent === "Reasoning")[n]!.click());
/** Scrolls the feed to `top` of a thousand pixels, of which a hundred show. */
const scrollTo = (top: number) => {
  const feed = host.querySelector<HTMLElement>(".feed-panel-feed")!;
  Object.defineProperties(feed, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 100, configurable: true },
  });
  act(() => {
    feed.scrollTop = top;
    feed.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
};

describe("a model's reasoning in the Run panel", () => {
  it("is open in full while it streams, and one line once the model moves on", () => {
    const long = Array.from({ length: 20 }, (_, i) => `Thought ${i}.`).join(" ");
    show(thinks(long));
    expect(blocks()).toEqual([long]);
    show(thinks(long), says("Right."));
    expect(blocks()).toEqual([null]);
    expect(host.textContent).toContain("Right.");
  });

  it("opens again, and stays as the Operator left it while the Run goes on", () => {
    show(thinks("One."), says("Right."));
    press(0);
    expect(blocks()).toEqual(["One."]);
    show(thinks("One."), says("Right."), turn, thinks("Two."));
    expect(blocks()).toEqual(["One.", "Two."]);
    press(1);
    show(thinks("One."), says("Right."), turn, thinks("Two. More."));
    expect(blocks()).toEqual(["One.", null]);
    press(0);
    expect(blocks()).toEqual([null, null]);
  });

  it("does not fold under the eyes of an Operator who has scrolled away", () => {
    show(thinks("One."));
    scrollTo(300);
    show(thinks("One."), says("Right."));
    expect(blocks()).toEqual(["One."]);
    scrollTo(900);
    expect(blocks()).toEqual([null]);
  });

  it("is kept out of what a screen reader is told as it changes", () => {
    show(thinks("One."));
    const text = host.querySelector("summary")!.nextElementSibling!;
    expect(text.closest("[aria-live]")!.getAttribute("aria-live")).toBe("off");
    expect(text.closest('[role="log"], [role="status"], [role="alert"]')).toBeNull();
  });
});
