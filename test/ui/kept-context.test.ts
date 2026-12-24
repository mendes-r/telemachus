// @vitest-environment jsdom
/** What Builder mode and Run mode say about a Kept Context. How the second border looks is for the e2e tests. */
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import { BoundPanel, StepContext } from "../../src/ui/editor/bound-panels.js";
import { WorkflowCanvas } from "../../src/ui/editor/canvas.js";
import { NoticeSign } from "../../src/ui/notice-sign.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunPanel } from "../../src/ui/run-panel.js";

const profiles = vi.hoisted(() => [
  { name: "m", provider: "anthropic", model: "m" },
  { name: "other", provider: "anthropic", model: "other" },
]);
vi.mock("../../src/ui/use-live-data.js", () => ({ useModelProfiles: () => profiles }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));
const show = (element: ReactElement) => act(() => root.render(element));
const at = (testId: string) => host.querySelector(`[data-testid="${testId}"]`)!;

const KEPT = "Keeps its context between Visits";
/** plan -> build -> check, with `keeps` for the Step check, and for a Context Bound of plan and build. */
const workflow = ({ step = false, bound = false, buildModel = "m", back = true } = {}) =>
  WorkflowSchema.parse({
    name: "W",
    steps: [
      { id: "plan", instruction: "Plan it.", model: "m" },
      { id: "build", instruction: "Build it.", model: buildModel },
      { id: "check", instruction: "Check it.", model: "m", keepsContext: step },
    ],
    transitions: [
      { from: "plan", to: "build" },
      { from: "build", to: "check" },
      ...(back ? [{ from: "check", to: "plan" }] : []),
    ],
    contextBounds: [{ id: "shared", steps: ["plan", "build"], keepsContext: bound }],
  });

describe("the canvas", () => {
  it.each([false, true])(
    "says that a Step has a Kept Context, and keeps its instruction (read only: %s)",
    (readOnly) => {
      show(createElement(WorkflowCanvas, { workflow: workflow({ step: true }), readOnly }));
      expect(at("step-check").textContent).toContain(KEPT);
      expect(at("step-check").getAttribute("title")).toBe(`${KEPT}\n\nCheck it.`);
      expect(at("step-plan").textContent).not.toContain(KEPT);
      expect(at("step-plan").getAttribute("title")).toBe("Plan it.");
      expect(at("context-bound-shared").textContent).not.toContain(KEPT);
    },
  );

  it.each([false, true])("says that a Context Bound has one, and not its Steps (read only: %s)", (readOnly) => {
    show(createElement(WorkflowCanvas, { workflow: workflow({ bound: true }), readOnly }));
    const bound = at("context-bound-shared");
    expect(bound.querySelector("title")?.textContent).toBe(KEPT);
    // The drawing, tooltip and all, is hidden from a screen reader, which gets the words beside it.
    const read = bound.cloneNode(true) as Element;
    read.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
    expect(read.textContent).toContain(KEPT);
    expect(at("step-plan").textContent).not.toContain(KEPT);
  });

  it("warns on a Context Bound's outline when no loop comes back to it", () => {
    const warning = () => at("bound-warnings-shared")?.querySelector("button")?.getAttribute("aria-label");
    show(createElement(WorkflowCanvas, { workflow: workflow({ bound: true }) }));
    expect(warning()).toBeUndefined();
    show(createElement(WorkflowCanvas, { workflow: workflow({ bound: true, back: false }) }));
    expect(warning()).toBe("1 warning: the Kept Context has no effect");
    act(() => at("bound-warnings-shared").querySelector("button")!.click());
    expect(at("bound-warnings-shared").querySelector("li")!.textContent).toMatch(/^Context Bound "shared" keeps/);
    show(createElement(WorkflowCanvas, { workflow: workflow({ bound: true, back: false, buildModel: "other" }) }));
    expect(warning()).toBe("2 warnings: the context is re-read, the Kept Context has no effect");
  });
});

describe("the settings", () => {
  it("of a Context Bound warn when no loop comes back to it", () => {
    const panel = (back: boolean) =>
      createElement(
        "div",
        null,
        createElement(NoticeSign),
        createElement(BoundPanel, { workflow: workflow({ bound: true, back }), boundId: "shared", onChange: () => {} }),
      );
    show(panel(true));
    expect(host.textContent).not.toContain("no loop");
    show(panel(false));
    expect(host.textContent).toContain('Context Bound "shared" keeps its context between Visits, but no loop');
  });

  it("say what adding a Step to a Context Bound did to its own Kept Context", () => {
    const notes = vi.fn();
    show(
      createElement(StepContext, {
        workflow: workflow({ step: true }),
        stepId: "check",
        onChange: () => {},
        onNotice: notes,
      }),
    );
    act(() => host.querySelector<HTMLElement>('[aria-label^="Add to Context Bound"]')!.click());
    expect(notes).toHaveBeenCalledWith([expect.stringContaining('Step "check" no longer has a Kept Context')]);
  });
});

it("the Run panel says when a Visit continues the Step's own earlier ones, and not of a context it shares", () => {
  const events: RunEvent[] = [
    { type: "step-started", step: "check" },
    { type: "step-output", step: "check", output: "1" },
    { type: "step-started", step: "check", continues: "check" },
  ];
  const panel = (wf: ReturnType<typeof workflow>) =>
    createElement(RunPanel, { model: reduceRun(events), workflow: wf, picked: null, actions: {} as never });
  show(panel(workflow({ step: true })));
  expect(host.textContent).toContain("Continues the context of its own earlier Visits");
  expect(host.textContent).not.toContain("context of Step");

  const shared = workflow({ bound: true });
  show(panel({ ...shared, contextBounds: [{ id: "shared", steps: ["build", "check"], keepsContext: true }] }));
  expect(host.textContent).toContain("Continues the context of Step check");
  expect(host.textContent).not.toContain("its own earlier Visits");
});
