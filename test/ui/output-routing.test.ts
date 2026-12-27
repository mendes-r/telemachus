import { describe, expect, it } from "vitest";
import { WorkflowSchema, type OutputField, type Workflow } from "../../src/engine/workflow-schema.js";
import { nextStepIs, setDecidedBy, setFields, setNextStep, setRoute } from "../../src/ui/editor/form-state.js";

const model = "m";
const verdict: OutputField = { name: "verdict", type: "choice", options: ["pass", "revise"], required: true };
const wf = (fields: OutputField[] = [verdict]): Workflow =>
  WorkflowSchema.parse({
    name: "W",
    steps: [
      { id: "review", instruction: "r", model, output: { fields } },
      { id: "draft", instruction: "d", model },
      { id: "publish", instruction: "p", model },
    ],
    transitions: [
      { from: "review", to: "draft" },
      { from: "review", to: "publish" },
    ],
  });
const routed = () => {
  let w = setDecidedBy(wf(), "review", "verdict");
  w = setRoute(w, "review", "pass", "publish", true);
  return setRoute(w, "review", "revise", "draft", true);
};
const whens = (w: Workflow) => w.transitions.map((t) => t.when);
const decidedBy = (w: Workflow) => w.steps[0]!.decidedBy;

describe("what decides the next Step", () => {
  it("sends a value to every Transition it is ticked on", () => {
    expect(whens(routed())).toEqual([["revise"], ["pass"]]);
    const both = setRoute(routed(), "review", "pass", "draft", true);
    expect(whens(both)).toEqual([["revise", "pass"], ["pass"]]);
    expect(whens(setRoute(both, "review", "pass", "draft", true))).toEqual(whens(both));
    expect(whens(setRoute(both, "review", "pass", "publish", false))).toEqual([["revise", "pass"], undefined]);
  });

  it("keeps the Transitions when the field or one of its options is renamed", () => {
    const w = setFields(routed(), "review", [{ ...verdict, name: "result" }], 0);
    expect(decidedBy(w)).toBe("result");
    expect(whens(w)).toEqual([["revise"], ["pass"]]);
    const renamed = setFields(routed(), "review", [{ ...verdict, options: ["ok", "revise"] }], 0);
    expect(whens(renamed)).toEqual([["revise"], ["ok"]]);
  });

  it("lets go of a removed option's value only", () => {
    const w = setFields(routed(), "review", [{ ...verdict, options: ["revise"] }], 0);
    expect(whens(w)).toEqual([["revise"], undefined]);
  });

  it("stops deciding when the field is removed or can no longer decide", () => {
    for (const w of [
      setFields(routed(), "review", []),
      setFields(routed(), "review", [{ name: "verdict", type: "text", required: true }], 0),
    ]) {
      expect(decidedBy(w)).toBeUndefined();
      expect(whens(w)).toEqual([undefined, undefined]);
    }
  });

  it("keeps a yes/no field's Transitions when it is edited", () => {
    const ok: OutputField = { name: "ok", type: "yes-no", required: true };
    let w = setDecidedBy(wf([ok]), "review", "ok");
    w = setRoute(w, "review", "yes", "publish", true);
    w = setFields(w, "review", [{ ...ok, description: "Good enough?" }], 0);
    expect(whens(w)).toEqual([undefined, ["yes"]]);
  });

  it("keeps the values another field has too when that field takes over", () => {
    const other: OutputField = { name: "other", type: "choice", options: ["pass", "publish"], required: true };
    const w = setDecidedBy(setFields(routed(), "review", [verdict, other]), "review", "other");
    // "pass" stays where it was sent; "publish" is new, and goes to the Step it is named like.
    expect(whens(w)).toEqual([undefined, ["pass", "publish"]]);
  });

  it("keeps the values when the deciding field changes between a choice and choices", () => {
    const w = setFields(routed(), "review", [{ ...verdict, type: "choices" }], 0);
    expect(nextStepIs(w, "review")).toBe("several");
    expect(whens(w)).toEqual([["revise"], ["pass"]]);
    const renamed = setFields(w, "review", [{ ...verdict, type: "choices", options: ["ok", "revise"] }], 0);
    expect(whens(renamed)).toEqual([["revise"], ["ok"]]);
  });
});

describe("the three ways to go on from a Step with several Transitions", () => {
  it("starts all when nothing decides, and says neither when what decides can't", () => {
    expect(nextStepIs(wf(), "review")).toBe("all");
    expect(nextStepIs(routed(), "review")).toBe("one");
    const broken = wf();
    broken.steps[0]!.decidedBy = "gone";
    expect(nextStepIs(broken, "review")).toBeUndefined();
    expect(nextStepIs(setNextStep(broken, "review", "all"), "review")).toBe("all");
  });

  it("comes back from start all to the same field and values", () => {
    const all = setNextStep(routed(), "review", "all");
    expect(nextStepIs(all, "review")).toBe("all");
    expect(all.steps[0]!.output.fields).toEqual([verdict]);
    expect(setNextStep(all, "review", "one")).toEqual(routed());
  });

  it("turns the deciding choice into choices and back, with its options and Transitions", () => {
    const several = setNextStep(routed(), "review", "several");
    expect(several.steps[0]!.output.fields).toEqual([{ ...verdict, type: "choices" }]);
    expect(decidedBy(several)).toBe("verdict");
    expect(whens(several)).toEqual([["revise"], ["pass"]]);
    expect(setNextStep(several, "review", "one")).toEqual(routed());
    // Also by way of start all.
    expect(setNextStep(setNextStep(several, "review", "all"), "review", "one")).toEqual(routed());
  });

  it("takes a field that fits rather than adding one", () => {
    const ok: OutputField = { name: "ok", type: "yes-no", required: true };
    const w = setNextStep(wf([ok, verdict]), "review", "one");
    expect(decidedBy(w)).toBe("ok");
    expect(w.steps[0]!.output.fields).toEqual([ok, verdict]);
    // The one whose values the Transitions still name comes before the first.
    const back = setNextStep(setNextStep(setDecidedBy(w, "review", "verdict"), "review", "all"), "review", "one");
    expect(decidedBy(back)).toBe("ok");
    const routedByVerdict = setRoute(setDecidedBy(w, "review", "verdict"), "review", "pass", "publish", true);
    expect(decidedBy(setNextStep(setNextStep(routedByVerdict, "review", "all"), "review", "one"))).toBe("verdict");
  });

  it("adds a field with an option for each Step when none fits", () => {
    const w = setNextStep(wf([]), "review", "several");
    expect(w.steps[0]!.output.fields).toEqual([
      { name: "summary", type: "text", required: true },
      { name: "decision", type: "choices", options: ["draft", "publish"], required: true },
    ]);
    expect(whens(w)).toEqual([["draft"], ["publish"]]);
    // A yes/no field can't hold several, so it stays and one is added.
    const ok: OutputField = { name: "ok", type: "yes-no", required: true };
    const beside = setNextStep(setDecidedBy(wf([ok]), "review", "ok"), "review", "several");
    expect(beside.steps[0]!.output.fields.map((f) => [f.name, f.type])).toEqual([
      ["ok", "yes-no"],
      ["decision", "choices"],
    ]);
  });
});
