import { describe, expect, it } from "vitest";
import { WorkflowSchema, type OutputField, type Workflow } from "../../src/engine/workflow-schema.js";
import { createDecisionField, setDecidedBy, setFields, setRoute } from "../../src/ui/editor/form-state.js";

const model = { name: "m" };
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
  w = setRoute(w, "review", "pass", "publish");
  return setRoute(w, "review", "revise", "draft");
};
const whens = (w: Workflow) => w.transitions.map((t) => t.when);
const decidedBy = (w: Workflow) => w.steps[0]!.decidedBy;

describe("what decides the next Step", () => {
  it("sends each value to one Transition, moving it when it is sent elsewhere", () => {
    expect(whens(routed())).toEqual([["revise"], ["pass"]]);
    expect(whens(setRoute(routed(), "review", "pass", "draft"))).toEqual([["revise", "pass"], undefined]);
    expect(whens(setRoute(routed(), "review", "pass", ""))).toEqual([["revise"], undefined]);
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
    w = setRoute(w, "review", "yes", "publish");
    w = setFields(w, "review", [{ ...ok, description: "Good enough?" }], 0);
    expect(whens(w)).toEqual([undefined, ["yes"]]);
  });

  it("creates a decision field already sent to the Steps, keeping room for free text", () => {
    const w = createDecisionField(wf([]), "review");
    expect(w.steps[0]!.output.fields.map((f) => f.name)).toEqual(["summary", "decision"]);
    expect(decidedBy(w)).toBe("decision");
    expect(whens(w)).toEqual([["draft"], ["publish"]]);
  });
});
