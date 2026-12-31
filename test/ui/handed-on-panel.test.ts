// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkflowSchema, type Workflow } from "../../src/engine/workflow-schema.js";
import { OutputSection } from "../../src/ui/editor/output-fields.js";
import { TransitionPanel } from "../../src/ui/editor/panels.js";
import { RunPanel } from "../../src/ui/run-panel.js";
import { reduceRun } from "../../src/ui/run-model.js";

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

const render = (node: ReactElement) => act(() => root.render(node));

const model = "m";
const workflow = ({ handsOn, ways = 2, bound = false }: { handsOn?: string[]; ways?: number; bound?: boolean } = {}) =>
  WorkflowSchema.parse({
    name: "W",
    steps: [
      {
        id: "review",
        instruction: "r",
        model,
        output: {
          fields: [
            { name: "verdict", type: "choice", options: ["pass", "revise"] },
            { name: "draft", type: "text" },
          ],
        },
        decidedBy: "verdict",
      },
      { id: "publish", instruction: "p", model },
      { id: "draft", instruction: "d", model },
    ],
    transitions: [
      { from: "review", to: "publish", when: ["pass"], ...(handsOn ? { handsOn } : {}) },
      { from: "review", to: "draft", when: ["revise"] },
    ].slice(0, ways),
    ...(bound ? { contextBounds: [{ id: "shared", steps: ["review", "publish"] }] } : {}),
  });

const handedOn = () => host.querySelector<HTMLElement>('section[aria-label="Handed on"]')!;
const boxes = () => [...handedOn().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const panel = (w: Workflow, onChange: (next: Workflow) => void = () => {}) =>
  render(createElement(TransitionPanel, { workflow: w, from: "review", to: "publish", onChange }));

describe("Handed on, in the Transition settings", () => {
  it("has a box per field, all ticked without a selection", () => {
    panel(workflow());
    expect(boxes().map((b) => [b.parentElement!.textContent!.trim(), b.checked])).toEqual([
      ["verdict", true],
      ["draft", true],
    ]);
  });

  it("unticking one, the deciding field too, selects the others", () => {
    let next: Workflow | undefined;
    panel(workflow(), (w) => (next = w));
    act(() => boxes()[0]!.click());
    expect(next!.transitions[0]!.handsOn).toEqual(["draft"]);
  });

  it("says when nothing is handed on", () => {
    panel(workflow({ handsOn: ["draft"] }));
    expect(handedOn().textContent).not.toContain("hands nothing on");
    panel(workflow({ handsOn: [] }));
    expect(handedOn().textContent).toContain("review hands nothing on to publish.");
  });

  it.each([
    ["the Step has one Transition", { ways: 1 }, "only one Transition"],
    ["both Steps are in one Context Bound", { bound: true }, "in one Context Bound"],
  ])("has no boxes when %s, and says why everything is available", (_, shape, why) => {
    panel(workflow({ handsOn: ["draft"], ...shape }));
    expect(boxes()).toHaveLength(0);
    expect(handedOn().textContent).toContain(why);
    expect(handedOn().textContent).toContain("verdict, draft");
  });
});

/**
 * Typing goes through the box itself: it withholds a name a sibling has, which is what lets a selection, stored by
 * name, stay with its field.
 */
describe("renaming a field key by key", () => {
  const editor = (names: string[], handsOn: string[]) => {
    let w = WorkflowSchema.parse({
      name: "W",
      steps: [
        { id: "review", instruction: "r", model, output: { fields: names.map((name) => ({ name, type: "text" })) } },
        { id: "publish", instruction: "p", model },
      ],
      transitions: [{ from: "review", to: "publish", handsOn }],
    });
    const draw = () =>
      render(
        createElement(OutputSection, {
          workflow: w,
          stepId: "review",
          onChange: (next) => {
            w = next;
            draw();
          },
        }),
      );
    draw();
    const line = (i: number) => host.querySelectorAll<HTMLButtonElement>(".field-line")[i]!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    return {
      /** Opens the field at `i` and puts each of `texts` in its name box in turn, then leaves the box. */
      type(i: number, texts: string[]) {
        act(() => line(i).click());
        const input = host.querySelector<HTMLInputElement>(".field-body input")!;
        act(() => input.focus());
        for (const text of texts)
          act(() => {
            setValue.call(input, text);
            input.dispatchEvent(new Event("input", { bubbles: true }));
          });
        act(() => input.blur());
        act(() => line(i).click());
      },
      handsOn: () => w.transitions[0]!.handsOn,
      names: () => w.steps[0]!.output.fields.map((f) => f.name),
    };
  };
  /** The texts a box holds while Backspace takes `from` down to `to`. */
  const backspacing = (from: string, to: string) =>
    Array.from({ length: from.length - to.length }, (_, i) => from.slice(0, from.length - 1 - i));

  it.each([
    ["the unticked one is renamed", ["summary"], ["summary"]],
    ["the ticked one is renamed", ["summary_long"], ["summa"]],
  ])("keeps each tick with its field past a sibling's name, when %s", (_, before, after) => {
    const e = editor(["summary_long", "summary", "x"], before);
    e.type(0, backspacing("summary_long", "summa"));
    expect(e.names()).toEqual(["summa", "summary", "x"]);
    expect(e.handsOn()).toEqual(after);
  });

  it("does not take a selection for everything while two names would match", () => {
    const e = editor(["draft", "drafts"], ["draft"]);
    e.type(1, [...backspacing("drafts", "draf"), "draf2"]);
    expect(e.names()).toEqual(["draft", "draf2"]);
    expect(e.handsOn()).toEqual(["draft"]);
  });

  it("keeps the ticks apart when two names are cleared one after the other", () => {
    const e = editor(["field_1", "field_2", "x"], ["field_1"]);
    e.type(0, backspacing("field_1", ""));
    e.type(1, backspacing("field_2", ""));
    expect(e.names()).toEqual(["", "f", "x"]);
    expect(e.handsOn()).toEqual([""]);
    e.type(0, ["a"]);
    expect(e.handsOn()).toEqual(["a"]);
  });
});

describe("a pending approval", () => {
  const approval = (w: Workflow) =>
    render(
      createElement(RunPanel, {
        model: reduceRun([
          { type: "step-started", step: "review" },
          {
            type: "run-paused",
            kind: "approval",
            step: "review",
            reason: "waiting",
            output: JSON.stringify({ verdict: "pass", draft: "Draft v1" }),
            to: ["publish"],
          },
        ]),
        workflow: w,
        picked: null,
        actions: {} as never,
      }),
    );
  /** Each field of the Output waiting for approval, as its name and its value. */
  const output = () =>
    [...host.querySelectorAll('[aria-label="Output awaiting approval from review"] dl > div')].map((field) => [
      field.querySelector("dt")!.textContent,
      field.querySelector("dd")!.textContent,
    ]);
  const box = () => host.querySelector('[aria-label="Pending approval"]')!.textContent;

  it("shows the whole Output and marks the fields that go on", () => {
    approval(workflow({ handsOn: ["draft"] }));
    expect(output()).toEqual([
      ["verdict", "pass"],
      ["draft (handed on)", "Draft v1"],
    ]);
    expect(box()).toContain("publish receives only the fields marked (handed on).");
  });

  it("says when none of them go on", () => {
    approval(workflow({ handsOn: [] }));
    expect(output()).toEqual([
      ["verdict", "pass"],
      ["draft", "Draft v1"],
    ]);
    expect(box()).toContain("publish receives none of it.");
  });

  it("marks nothing when everything goes on", () => {
    approval(workflow());
    expect(output()).toEqual([
      ["verdict", "pass"],
      ["draft", "Draft v1"],
    ]);
    expect(box()).toContain("publish receives all of it.");
  });
});
