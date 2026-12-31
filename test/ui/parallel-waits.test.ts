// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunPanel } from "../../src/ui/run-panel.js";
import type { RunActions } from "../../src/ui/use-run.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const actions = {
  approve: vi.fn(async () => true),
  reject: vi.fn(async () => true),
  resume: vi.fn(async () => true),
  answer: vi.fn(async () => ({ sent: true })),
};
const show = (events: RunEvent[], waitsAt?: string) =>
  act(() =>
    root.render(
      createElement(RunPanel, {
        model: reduceRun(events),
        picked: null,
        waitsAt,
        actions: actions as unknown as RunActions,
      }),
    ),
  );

const started = (step: string): RunEvent => ({ type: "step-started", step });
const output = (step: string): RunEvent => ({ type: "step-output", step, output: step });
const waits = (step: string, more: object = {}): RunEvent => ({
  type: "run-paused",
  kind: "approval",
  step,
  output: `Output of ${step}`,
  reason: "r",
  to: ["d"],
  othersGoOn: true,
  ...more,
});
const asks = (step: string): RunEvent => ({
  type: "question-asked",
  step,
  attempt: 1,
  question: "Which tone?",
  questionId: `q-${step}`,
  askedAt: "2026-01-01T00:00:00.000Z",
});
const held = (step: string, decision: "approved" | "rejected" = "approved"): RunEvent => ({
  type: "approval-decided",
  step,
  decision,
  held: true,
});

/** b waits for approval, then c asks, then e is out of attempts, while f works. */
const THREE = [
  ...["b", "c", "e", "f"].map(started),
  output("b"),
  waits("b"),
  asks("c"),
  waits("e", { kind: "exhausted", reason: "Out of attempts" }),
];

const pinned = () => [...host.querySelectorAll<HTMLElement>(".feed-panel-pinned")].filter((s) => !s.hidden);
const title = () => pinned().map((s) => s.querySelector("h3")!.textContent);
const button = (name: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => !b.closest("[hidden]") && (b.getAttribute("aria-label") ?? b.textContent) === name,
  )!;
const click = (name: string) => act(async () => button(name).click());
const box = () => pinned()[0]!.querySelector("textarea")!;
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
const said = () => [...host.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(" ");

it("pins one of several at a time, the longest wait first, and keeps what is written when moving between them", async () => {
  show(THREE);
  expect(title()).toEqual(["Approve the Output of b?"]);
  expect(said()).toContain("1 of 3");
  type("Shorter");
  await click("Next that waits");
  expect(title()).toEqual(["Waiting for your answer: c"]);
  type("Dry");
  await click("Next that waits");
  expect(title()).toEqual(["Resume e?"]);
  expect(pinned()[0]!.textContent).toContain("Out of attempts");
  await click("Next that waits");
  expect(box().value).toBe("Shorter");
  await click("Previous that waits");
  await click("Previous that waits");
  expect(box().value).toBe("Dry");
  await click("Send answer");
  expect(actions.answer).toHaveBeenCalledWith("Dry", [], "q-c");
  await click("Next that waits");
  await click("Resume");
  expect(actions.resume).toHaveBeenCalledWith("e");
});

it("stays at what the Operator is at when more waits or something else is decided", async () => {
  show(THREE.slice(0, -1));
  await click("Next that waits");
  type("Dry");
  show(THREE);
  expect(said()).toContain("2 of 3");
  show([...THREE, held("b")]);
  expect(said()).toContain("1 of 2");
  expect(box().value).toBe("Dry");
});

it("moves the focus on to what waits next once one is decided", () => {
  show(THREE);
  act(() => button("Approve").focus());
  show([...THREE, held("b")]);
  expect(document.activeElement!.textContent).toBe("Waiting for your answer: c");
});

it("begins with the Step it is opened for", async () => {
  show(THREE, "c");
  expect(title()).toEqual(["Waiting for your answer: c"]);
  await click("Next that waits");
  expect(title()).toEqual(["Resume e?"]);
});

it("says that a decision waits for the other paths, and for which", () => {
  show([...THREE, held("b", "rejected")]);
  expect(said()).toContain(
    "b: Rejected. It runs again with your comment once no other Parallel Path is running: f is still working, and c is waiting for your answer.",
  );
  show([...THREE, held("b", "rejected"), { type: "decision-applied", step: "b" }]);
  expect(said()).not.toContain("b:");
});

it("has no count for one thing, and leaves resuming outside Parallel Paths to the button beside the Run's name", () => {
  show([started("b"), output("b"), waits("b", { othersGoOn: undefined })]);
  expect(title()).toEqual(["Approve the Output of b?"]);
  expect(button("Next that waits")).toBeUndefined();
  show([started("b"), waits("b", { kind: "limit", othersGoOn: undefined })]);
  expect(pinned()).toEqual([]);
});

it("names every Step that approving leads to", () => {
  show([started("b"), output("b"), waits("b", { to: ["x", "y", "z"], othersGoOn: undefined })]);
  expect(pinned()[0]!.textContent).toContain("Approve and the Run goes on to x, y and z.");
});
