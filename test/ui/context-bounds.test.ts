import { describe, expect, it } from "vitest";
import { parseWorkflow } from "../../src/engine/workflows.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import type { ModelProfile } from "../../src/engine/model-profile.js";
import * as bounds from "../../src/ui/editor/context-bounds.js";

const { deleteBound, deleteSteps, deleteTransitions, removeStepFromBound, renameBound, startsFreshContext } = bounds;

const PROFILES: ModelProfile[] = [
  { name: "Anthropic · m", provider: "anthropic", model: "m" },
  { name: "local", provider: "ollama", model: "m" },
];
const share = (wf: Workflow, ids: string[]) => bounds.shareContext(wf, ids, PROFILES);
const shareContext = (wf: Workflow, ids: string[]) => share(wf, ids).workflow;
const shareContextProblem = (wf: Workflow, ids: string[]) => bounds.shareContextProblem(wf, ids, PROFILES);
const joinableBounds = (wf: Workflow, step: string) => bounds.joinableBounds(wf, step, PROFILES);
const joinableSteps = (wf: Workflow, bound: string) => bounds.joinableSteps(wf, bound, PROFILES);
const add = (wf: Workflow, bound: string, step: string) => bounds.addStepToBound(wf, bound, step, PROFILES);
const addStepToBound = (wf: Workflow, bound: string, step: string) => add(wf, bound, step).workflow;

const step = (id: string) => `  - { id: ${id}, instruction: "Do ${id}.", model: { name: m } }`;
/** a -> b -> c -> d -> e in a line, plus x -> c from outside. */
const chain = (extra = ""): Workflow => {
  const ids = ["a", "b", "c", "d", "e", "x"];
  const text = `name: W\nsteps:\n${ids.map(step).join("\n")}\ntransitions:\n${["a>b", "b>c", "c>d", "d>e", "x>c"]
    .map((t) => `  - { from: ${t[0]}, to: ${t[2]} }`)
    .join("\n")}\n${extra}`;
  return parseWorkflow("w", text).workflow!;
};
const bound = (wf: Workflow) => wf.contextBounds;

describe("sharing a context", () => {
  it("makes a bound of connected Steps, in Step order", () => {
    const wf = shareContext(chain(), ["c", "a", "b"]);
    expect(bound(wf)).toEqual([{ id: "bound-1", steps: ["a", "b", "c"] }]);
  });

  it("says why not, for fewer than two Steps, Steps not joined, and a Step already in a bound", () => {
    const wf = chain();
    expect(shareContextProblem(wf, ["a"])).toMatch(/two or more/);
    expect(shareContextProblem(wf, [])).toMatch(/two or more/);
    expect(shareContextProblem(wf, ["a", "d"])).toMatch(/joined by Transitions/);
    expect(shareContextProblem(wf, ["a", "b"])).toBeNull();
    const shared = shareContext(wf, ["a", "b"]);
    expect(shareContextProblem(shared, ["b", "c"])).toMatch(/"b" is in more than one Context Bound/);
    expect(shareContext(shared, ["b", "c"])).toBe(shared);
  });

  it("refuses Steps that use different Providers, as validation would once it is saved", () => {
    const wf = chain();
    const mixed = {
      ...wf,
      steps: wf.steps.map((s) => (s.id === "b" ? { ...s, model: "local" } : s)),
    };
    expect(shareContextProblem(mixed, ["a", "b"])).toMatch(/mixes Providers/);
    expect(shareContext(mixed, ["a", "b"])).toBe(mixed);
    // Nor can such a Step join a bound later.
    const shared = shareContext(mixed, ["c", "d"]);
    expect(joinableBounds(shared, "b")).toEqual([]);
    expect(joinableBounds(shared, "e").map((b) => b.id)).toEqual(["bound-1"]);
  });

  it("gives each bound its own id", () => {
    const wf = shareContext(shareContext(chain(), ["a", "b"]), ["d", "e"]);
    expect(bound(wf)?.map((b) => b.id)).toEqual(["bound-1", "bound-2"]);
  });
});

describe("renaming and deleting a bound", () => {
  it("renames it, and an empty name takes the name off", () => {
    const wf = renameBound(shareContext(chain(), ["a", "b"]), "bound-1", "Plan");
    expect(bound(wf)?.[0]?.name).toBe("Plan");
    expect(bound(renameBound(wf, "bound-1", ""))?.[0]).toEqual({ id: "bound-1", steps: ["a", "b"] });
  });

  it("deleting it changes no Step or Transition, and leaves no empty list", () => {
    const wf = shareContext(chain(), ["a", "b"]);
    const after = deleteBound(wf, "bound-1");
    expect(after.contextBounds).toBeUndefined();
    expect(after.steps).toEqual(wf.steps);
    expect(after.transitions).toEqual(wf.transitions);
  });
});

describe("deleting what a bound is made of", () => {
  const five = () => shareContext(chain(), ["a", "b", "c", "d", "e"]);

  it("splits a bound in two when a Transition goes, and says so", () => {
    const { workflow, notes } = deleteTransitions(five(), [{ from: "b", to: "c" }]);
    expect(bound(workflow)).toEqual([
      { id: "bound-1", steps: ["a", "b"] },
      { id: "bound-1-2", steps: ["c", "d", "e"] },
    ]);
    expect(notes).toEqual([expect.stringContaining("split into 2")]);
  });

  it("removes a piece left with one Step", () => {
    const { workflow } = deleteTransitions(five(), [{ from: "a", to: "b" }]);
    expect(bound(workflow)).toEqual([{ id: "bound-1", steps: ["b", "c", "d", "e"] }]);
    const both = deleteTransitions(five(), [
      { from: "b", to: "c" },
      { from: "c", to: "d" },
    ]);
    expect(bound(both.workflow)).toEqual([
      { id: "bound-1", steps: ["a", "b"] },
      { id: "bound-1-2", steps: ["d", "e"] },
    ]);
  });

  it("removes the bound when no piece has two Steps", () => {
    const { workflow, notes } = deleteSteps(shareContext(chain(), ["a", "b"]), ["b"]);
    expect(workflow.contextBounds).toBeUndefined();
    expect(notes).toEqual([expect.stringContaining("was removed")]);
  });

  it("deleting a Step in the middle splits around it and drops its Transitions", () => {
    const { workflow } = deleteSteps(shareContext(chain(), ["a", "b", "c", "d", "e"]), ["c"]);
    expect(workflow.steps.map((s) => s.id)).toEqual(["a", "b", "d", "e", "x"]);
    expect(workflow.transitions).toHaveLength(2);
    expect(bound(workflow)).toEqual([
      { id: "bound-1", steps: ["a", "b"] },
      { id: "bound-1-2", steps: ["d", "e"] },
    ]);
  });

  it("is quiet when the bound stays connected", () => {
    const wf = shareContext(chain(), ["a", "b", "c"]);
    const { workflow, notes } = deleteSteps(wf, ["x"]);
    expect(notes).toEqual([]);
    expect(bound(workflow)).toEqual(bound(wf));
  });
});

describe("removing a Step from its bound", () => {
  it("keeps the bound when two Steps remain joined", () => {
    const { workflow } = removeStepFromBound(shareContext(chain(), ["a", "b", "c"]), "a");
    expect(bound(workflow)).toEqual([{ id: "bound-1", steps: ["b", "c"] }]);
  });

  it("removes the bound when one Step would be left", () => {
    const { workflow } = removeStepFromBound(shareContext(chain(), ["a", "b"]), "a");
    expect(workflow.contextBounds).toBeUndefined();
  });
});

describe("Transitions entering a bound", () => {
  it("start a fresh context only when they come from outside it", () => {
    const wf = shareContext(chain(), ["b", "c"]);
    expect(startsFreshContext(wf, { from: "x", to: "c" })).toBe(true);
    expect(startsFreshContext(wf, { from: "a", to: "b" })).toBe(true);
    expect(startsFreshContext(wf, { from: "b", to: "c" })).toBe(false);
    expect(startsFreshContext(wf, { from: "c", to: "d" })).toBe(false);
  });
});

describe("adding a Step to a bound", () => {
  const shared = () => shareContext(chain(), ["b", "c"]);

  it("offers the Steps a Transition joins to the bound, whichever way it points", () => {
    expect(joinableSteps(shared(), "bound-1")).toEqual(["a", "d", "x"]);
    expect(joinableBounds(shared(), "a").map((b) => b.id)).toEqual(["bound-1"]);
  });

  it("offers none to a Step that is already in a bound or joined to none", () => {
    expect(joinableBounds(shared(), "b")).toEqual([]);
    expect(joinableBounds(shared(), "e")).toEqual([]);
  });

  it("adds the Step in Step order and keeps the bound's name", () => {
    const wf = addStepToBound(renameBound(shared(), "bound-1", "Plan"), "bound-1", "a");
    expect(bound(wf)).toEqual([{ id: "bound-1", name: "Plan", steps: ["a", "b", "c"] }]);
  });

  it("changes nothing for a Step that can't join", () => {
    const wf = shared();
    expect(addStepToBound(wf, "bound-1", "e")).toBe(wf);
  });
});

describe("a Kept Context", () => {
  const { setBoundKeepsContext } = bounds;
  const keeping = (id: string, wf = chain()): Workflow => ({
    ...wf,
    steps: wf.steps.map((s) => (s.id === id ? { ...s, keepsContext: true } : s)),
  });
  const keepers = (wf: Workflow) => wf.steps.filter((s) => s.keepsContext).map((s) => s.id);

  it("is turned on and off for a bound, and entering that bound no longer starts afresh", () => {
    const shared = shareContext(chain(), ["b", "c"]);
    const on = setBoundKeepsContext(shared, "bound-1", true);
    expect(bound(on)).toEqual([{ id: "bound-1", steps: ["b", "c"], keepsContext: true }]);
    expect(startsFreshContext(on, { from: "x", to: "c" })).toBe(false);
    expect(setBoundKeepsContext(on, "bound-1", false)).toEqual(shared);
  });

  it("of a Step is given up when it joins a bound, and other Steps keep theirs", () => {
    expect(keepers(shareContext(keeping("e", keeping("b")), ["b", "c"]))).toEqual(["e"]);
    const joined = addStepToBound(keeping("a", shareContext(chain(), ["b", "c"])), "bound-1", "a");
    expect(keepers(joined)).toEqual([]);
    expect(bound(joined)![0]!.keepsContext).toBeUndefined();
  });

  it("of a bound stays with every piece it is split into", () => {
    const on = setBoundKeepsContext(shareContext(chain(), ["a", "b", "c", "d"]), "bound-1", true);
    const { workflow } = deleteTransitions(on, [{ from: "b", to: "c" }]);
    expect(bound(workflow)!.map((b) => [b.steps, b.keepsContext])).toEqual([
      [["a", "b"], true],
      [["c", "d"], true],
    ]);
  });

  it("of a Step that joins a bound is said to be gone, and what the bound does instead", () => {
    const wf = keeping("a", shareContext(chain(), ["b", "c"]));
    expect(add(wf, "bound-1", "a").notes).toEqual([
      'Step "a" no longer has a Kept Context: Context Bound "bound-1", which it is now in, has none.',
    ]);
    expect(add(setBoundKeepsContext(wf, "bound-1", true), "bound-1", "a").notes).toEqual([
      'Step "a" no longer has a Kept Context of its own: it now shares that of Context Bound "bound-1".',
    ]);
    expect(share(keeping("b", keeping("c")), ["b", "c"]).notes).toEqual([
      'Steps "b", "c" no longer have a Kept Context: Context Bound "bound-1", which they are now in, has none.',
    ]);
  });

  it("is not mentioned when no Step had one to lose", () => {
    expect(share(chain(), ["b", "c"]).notes).toEqual([]);
    expect(add(shareContext(chain(), ["b", "c"]), "bound-1", "a").notes).toEqual([]);
    expect(deleteTransitions(shareContext(chain(), ["a", "b"]), [{ from: "a", to: "b" }]).notes).toHaveLength(1);
  });

  it("of a bound is said to be gone for each Step left in no bound", () => {
    const on = setBoundKeepsContext(shareContext(chain(), ["a", "b", "c", "d"]), "bound-1", true);
    expect(deleteTransitions(on, [{ from: "a", to: "b" }]).notes).toContain(
      'Step "a" no longer has a Kept Context: it is in no Context Bound now.',
    );
    expect(removeStepFromBound(on, "c").notes).toContain(
      'Steps "c", "d" no longer have a Kept Context: they are in no Context Bound now.',
    );
    // A deleted Step has nothing to lose, and a clean split leaves none alone.
    expect(deleteSteps(on, ["a"]).notes).toEqual([]);
    expect(deleteTransitions(on, [{ from: "b", to: "c" }]).notes).toEqual([expect.stringContaining("split into 2")]);
  });
});
