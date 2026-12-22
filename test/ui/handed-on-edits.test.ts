import { describe, expect, it } from "vitest";
import { WorkflowSchema, type OutputField, type Workflow } from "../../src/engine/workflow-schema.js";
import { createDecisionField, setFields, setHandedOn } from "../../src/ui/editor/form-state.js";

const model = "m";
const text = (name: string): OutputField => ({ name, type: "text", required: true });
const verdict: OutputField = { name: "verdict", type: "choice", options: ["pass", "revise"], required: true };
const all = [verdict, text("draft"), text("summary")];
const wf = (handsOn?: string[], fields: OutputField[] = all): Workflow =>
  WorkflowSchema.parse({
    name: "W",
    steps: [
      { id: "review", instruction: "r", model, output: { fields } },
      { id: "draft", instruction: "d", model },
      { id: "publish", instruction: "p", model },
    ],
    transitions: [
      { from: "review", to: "publish", ...(handsOn ? { handsOn } : {}) },
      { from: "review", to: "draft" },
    ],
  });
const handsOn = (w: Workflow) => w.transitions.map((t) => t.handsOn);
const tick = (w: Workflow, name: string, on: boolean) => setHandedOn(w, "review", "publish", name, on);

describe("choosing the fields a Transition hands on", () => {
  it("starts from every field, and any of them can be unticked, the deciding one too", () => {
    expect(handsOn(tick(wf(), "verdict", false))).toEqual([["draft", "summary"], undefined]);
  });

  it("keeps the fields in the order the Step declares them", () => {
    expect(handsOn(tick(wf(["summary"]), "verdict", true))).toEqual([["verdict", "summary"], undefined]);
  });

  it("removes handsOn once every field is ticked again", () => {
    const w = tick(tick(wf(), "draft", false), "draft", true);
    expect(w.transitions[0]).toEqual({ from: "review", to: "publish" });
  });

  it("keeps an empty selection when the last field is unticked", () => {
    expect(handsOn(tick(wf(["draft"]), "draft", false))).toEqual([[], undefined]);
  });
});

describe("editing the fields of a Step with selections", () => {
  it("keeps a renamed field's selection", () => {
    const w = setFields(wf(["draft"]), "review", [verdict, text("text"), text("summary")], 1);
    expect(handsOn(w)).toEqual([["text"], undefined]);
  });

  it("takes a deleted field out of the selection", () => {
    const w = setFields(wf(["draft", "summary"]), "review", [verdict, text("summary")]);
    expect(handsOn(w)).toEqual([["summary"], undefined]);
  });

  it("leaves an empty selection, not everything, when the last selected field is deleted", () => {
    expect(handsOn(setFields(wf(["draft"]), "review", [verdict, text("summary")]))).toEqual([[], undefined]);
    expect(handsOn(setFields(wf(["draft"]), "review", []))).toEqual([[], undefined]);
  });

  it("ticks an added field on every Transition out of the Step, an empty selection included", () => {
    expect(handsOn(setFields(wf(["draft"]), "review", [...all, text("note")]))).toEqual([["draft", "note"], undefined]);
    expect(handsOn(setFields(wf([]), "review", [...all, text("note")]))).toEqual([["note"], undefined]);
  });

  it("does the same for the decision field it creates", () => {
    const w = createDecisionField(wf(["draft"], [text("draft"), text("summary")]), "review");
    expect(handsOn(w)).toEqual([["draft", "decision"], undefined]);
  });

  it("removes handsOn when it has come to name every field", () => {
    const w = setFields(wf(["verdict", "draft"]), "review", [verdict, text("draft")]);
    expect(w.transitions[0]).toEqual({ from: "review", to: "publish" });
  });

  it("leaves selections alone when fields are only moved", () => {
    const w = setFields(wf(["draft"]), "review", [text("summary"), verdict, text("draft")]);
    expect(handsOn(w)).toEqual([["draft"], undefined]);
  });
});
