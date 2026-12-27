// @vitest-environment jsdom
/** How Builder mode draws and edits Parallel Paths. How the marks look is for the e2e tests. */
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkflowSchema, type OutputField, type Workflow } from "../../src/engine/workflow-schema.js";
import { WorkflowCanvas } from "../../src/ui/editor/canvas.js";
import { Outline } from "../../src/ui/editor/outline.js";
import { NextStepSection, OutputSection } from "../../src/ui/editor/output-fields.js";
import { parallelMarks } from "../../src/ui/editor/parallel-marks.js";
import { TransitionPanel } from "../../src/ui/editor/panels.js";

vi.mock("../../src/ui/use-live-data.js", () => ({ useModelProfiles: () => [] }));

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

const model = "m";
const reviews: OutputField = { name: "reviews", type: "choices", options: ["security", "style"], required: true };
const verdict: OutputField = { name: "verdict", type: "choice", options: ["both", "style"], required: true };
type When = { security?: string[]; style?: string[] };
/** triage -> security and style -> report. */
const workflow = (fields: OutputField[] = [], decidedBy?: string, when: When = {}) =>
  WorkflowSchema.parse({
    name: "W",
    steps: [
      { id: "triage", instruction: "t", model, output: { fields }, decidedBy },
      { id: "security", instruction: "s", model },
      { id: "style", instruction: "s", model },
      { id: "report", instruction: "r", model },
    ],
    transitions: [
      { from: "triage", to: "security", when: when.security },
      { from: "triage", to: "style", when: when.style },
      { from: "security", to: "report" },
      { from: "style", to: "report" },
    ],
  });

/** Shows an editor of the Workflow that takes its own edits, and gives the Workflow as it is now. */
function edit(wf: Workflow, panel: (w: Workflow, onChange: (next: Workflow) => void) => ReactElement) {
  let now = wf;
  const draw = () => show(panel(now, (next) => ((now = next), draw())));
  draw();
  return () => now;
}
const whens = (w: Workflow) => w.transitions.slice(0, 2).map((t) => t.when);

/** The box or option button with this label inside `within`. */
function tick(label: string, within: ParentNode = host): HTMLInputElement {
  const found = [...within.querySelectorAll("label")].find((l) => l.textContent!.trim() === label);
  if (!found) throw new Error(`No "${label}" in: ${host.textContent}`);
  return found.querySelector("input")!;
}

describe("Next Step, in the Step settings", () => {
  const nextStep = (wf: Workflow) =>
    edit(wf, (w, onChange) => createElement(NextStepSection, { workflow: w, stepId: "triage", onChange }));
  const chosen = () => host.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.parentElement!.textContent;
  const goTo = (label: string) => host.querySelector(`[role="group"][aria-label="${label}"]`)!;

  it("offers the three ways, and starts as Start all", () => {
    const now = nextStep(workflow());
    expect([...host.querySelectorAll('input[type="radio"]')].map((r) => r.parentElement!.textContent!.trim())).toEqual([
      "Start all",
      "One value decides",
      "Several choices decide",
    ]);
    expect(chosen()).toContain("Start all");
    expect(host.textContent).toContain("meet at the Joining Step report");
    act(() => tick("Several choices decide").click());
    expect(chosen()).toContain("Several choices decide");
    expect(now().steps[0]!.output.fields.at(-1)).toMatchObject({ name: "decision", type: "choices" });
    act(() => tick("Start all").click());
    expect(now().steps[0]!.decidedBy).toBeUndefined();
  });

  it("ticks a value for several Steps", () => {
    const now = nextStep(workflow([verdict], "verdict", { security: ["both"], style: ["style"] }));
    const both = goTo("When verdict is both, go to");
    expect([tick("security", both).checked, tick("style", both).checked]).toEqual([true, false]);
    act(() => tick("style", both).click());
    expect(whens(now())).toEqual([["both"], ["style", "both"]]);
    act(() => tick("security", both).click());
    expect(whens(now())).toEqual([undefined, ["style", "both"]]);
  });

  it("chooses neither way when the field it names can't decide, and says so", () => {
    nextStep(workflow([], "gone"));
    expect(chosen()).toBeUndefined();
    expect(host.textContent).toContain('"gone" can\'t decide');
  });
});

describe("the Output editor", () => {
  const select = (value: string) =>
    act(() => {
      const box = host.querySelector<HTMLSelectElement>(".field-body select")!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("change", { bubbles: true }));
    });
  const types = (within: Element) =>
    [...within.querySelectorAll(".field-body select option")].map((o) => o.textContent);
  const output = (wf: Workflow, onNotice?: (notes: string[]) => void) =>
    edit(wf, (w, onChange) => createElement(OutputSection, { workflow: w, stepId: "triage", onChange, onNotice }));

  it("offers Choices and edits its options, but not for the items of a list", () => {
    const now = output(workflow([{ name: "f", type: "text", required: true }]));
    act(() => host.querySelector<HTMLButtonElement>(".field-line")!.click());
    expect(types(host)).toContain("Choices");
    select("choices");
    const add = [...host.querySelectorAll("button")].find((b) => b.textContent === "Add option")!;
    act(() => add.click());
    expect(now().steps[0]!.output.fields).toEqual([
      { name: "f", type: "choices", options: ["option_1"], required: true },
    ]);

    output(
      workflow([{ name: "l", type: "list", required: true, fields: [{ name: "i", type: "text", required: true }] }]),
    );
    const items = host.querySelector(".field-items")!;
    act(() => items.querySelector<HTMLButtonElement>(".field-line")!.click());
    expect(types(items)).not.toContain("Choices");
  });

  it("says when an edit leaves nothing to decide, so that all Transitions are taken", () => {
    let said: string[] = [];
    const routed = () => workflow([reviews], "reviews", { security: ["security"], style: ["style"] });
    const now = output(routed(), (notes) => (said = notes));
    act(() => host.querySelector<HTMLButtonElement>(".field-line")!.click());
    select("choice");
    expect(said).toEqual([]);
    select("text");
    expect(now().steps[0]!.decidedBy).toBeUndefined();
    expect(said).toEqual([
      '"reviews" no longer decides the next Step of triage, so all its Transitions are taken now.',
    ]);
  });
});

describe("Taken when, in the Transition settings", () => {
  const transition = (wf: Workflow) =>
    edit(wf, (w, onChange) =>
      createElement(TransitionPanel, { workflow: w, from: "triage", to: "security", onChange }),
    );
  const part = (name: string) => host.querySelector(`section[aria-label="${name}"]`)!;

  it("ticks a value without taking it from another Transition, and names where else it goes", () => {
    const now = transition(workflow([reviews], "reviews", { security: ["security"], style: ["style"] }));
    expect(part("Taken when").textContent).toContain("reviews includes");
    act(() => tick("style (goes to style)").click());
    expect(whens(now())).toEqual([["security", "style"], ["style"]]);
    expect(tick("style (also goes to style)").checked).toBe(true);
  });

  it("says that it is taken with every other when nothing decides", () => {
    transition(workflow());
    expect(part("Taken when").textContent).toContain("Always, with every other Transition out of triage");
    act(() => tick("Operator approval").click());
    const before = part("Before it is taken").textContent;
    expect(before).toContain("covers every Transition taken with this one");
    expect(before).not.toContain("another way");
  });
});

describe("the canvas", () => {
  /** What a screen reader reads: without what is hidden from it. */
  const read = (el: Element) => {
    const copy = el.cloneNode(true) as Element;
    copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
    return copy.textContent!.replace(/\s+/g, " ");
  };
  const at = (step: string) => host.querySelector(`[data-testid="step-${step}"]`)!;
  const canvas = (wf: Workflow) => show(createElement(WorkflowCanvas, { workflow: wf }));
  const WAITS = "Joining Step: waits for all the Parallel Paths that triage started";

  it("says at the Joining Step, and only there, that it waits for all", () => {
    canvas(workflow());
    expect(at("report").textContent).toContain("Waits for all");
    expect(read(at("report"))).toContain(WAITS);
    for (const step of ["triage", "security", "style"]) expect(at(step).textContent).not.toContain("Waits for all");
    // One value for each Transition: only ever one is taken.
    canvas(workflow([{ ...reviews, type: "choice" }], "reviews", { security: ["security"], style: ["style"] }));
    expect(at("report").textContent).not.toContain("Waits for all");
  });
});

describe("which Transitions are marked", () => {
  const marked = (wf: Workflow) => Object.fromEntries(parallelMarks(wf).together);
  const each = { security: ["security"], style: ["style"] };

  it("marks those that start together, with the others they start with", () => {
    const both = { "triage->security": ["style"], "triage->style": ["security"] };
    expect(marked(workflow())).toEqual(both);
    expect(marked(workflow([reviews], "reviews", each))).toEqual(both);
    expect(marked(workflow([verdict], "verdict", { security: ["both"], style: ["both", "style"] }))).toEqual(both);
    expect(marked(workflow([{ ...reviews, type: "choice" }], "reviews", each))).toEqual({});
    expect(marked(workflow([], "gone"))).toEqual({});
  });

  it("marks a second Transition as soon as it is drawn, before the paths meet anywhere", () => {
    const wf = workflow();
    const drawn = { ...wf, transitions: wf.transitions.slice(0, 2) };
    expect(Object.keys(marked(drawn))).toHaveLength(2);
    expect(parallelMarks(drawn).joining.size).toBe(0);
    expect(marked({ ...wf, transitions: wf.transitions.slice(0, 1) })).toEqual({});
  });
});

describe("the Outline", () => {
  it("names the values of a Transition only while a field decides", () => {
    const outline = (wf: Workflow) => {
      const props = { workflow: wf, subject: null, onSelect: () => {}, onClose: () => {}, children: null };
      show(createElement(Outline, props));
      return host.textContent!;
    };
    const when = { security: ["security"], style: ["style"] };
    expect(outline(workflow([reviews], "reviews", when))).toContain("to security when security");
    expect(outline(workflow([reviews], undefined, when))).not.toContain("when");
  });
});
