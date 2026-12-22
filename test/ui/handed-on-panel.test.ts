// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkflowSchema, type Workflow } from "../../src/engine/workflow-schema.js";
import { TransitionPanel } from "../../src/ui/editor/panels.js";
import { RunPanel } from "../../src/ui/run-panel.js";
import type { RunModel } from "../../src/ui/run-model.js";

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
    ["both Steps share a context", { bound: true }, "share one context"],
  ])("has no boxes when %s, and says why everything is available", (_, shape, why) => {
    panel(workflow({ handsOn: ["draft"], ...shape }));
    expect(boxes()).toHaveLength(0);
    expect(handedOn().textContent).toContain(why);
    expect(handedOn().textContent).toContain("verdict, draft");
  });
});

describe("a pending approval", () => {
  const approval = (w: Workflow) =>
    render(
      createElement(RunPanel, {
        model: {
          events: [],
          steps: {},
          pause: {
            kind: "approval",
            step: "review",
            output: JSON.stringify({ verdict: "pass", draft: "Draft v1" }),
            to: "publish",
          },
        } as unknown as RunModel,
        workflow: w,
        picked: null,
        actions: {} as never,
      }),
    );
  const output = () => host.querySelector('[aria-label="Output awaiting approval from review"]')!.textContent;
  const box = () => host.querySelector('[aria-label="Pending approval"]')!.textContent;

  it("shows the whole Output and marks the fields that go on", () => {
    approval(workflow({ handsOn: ["draft"] }));
    expect(output()).toBe("verdict: pass\n\ndraft (handed on): Draft v1");
    expect(box()).toContain("publish receives only the fields marked (handed on).");
  });

  it("says when none of them go on", () => {
    approval(workflow({ handsOn: [] }));
    expect(output()).toBe("verdict: pass\n\ndraft: Draft v1");
    expect(box()).toContain("publish receives none of it.");
  });

  it("marks nothing when everything goes on", () => {
    approval(workflow());
    expect(output()).toBe("verdict: pass\n\ndraft: Draft v1");
    expect(box()).toContain("publish receives all of it.");
  });
});
