import { describe, expect, it } from "vitest";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import {
  autoLayout,
  boundGeometries,
  BOUND_LABEL_ROOM,
  edgeId,
  stepPositions,
  transitionRoutes,
  UNMEASURED,
  withLayout,
} from "../../src/ui/editor/geometry.js";
import { BOUND_PAD } from "../../src/ui/editor/layout.js";

const wf = (ids: string[], transitions: [string, string][] = [], bounds: string[][] = []): Workflow =>
  ({
    name: "w",
    steps: ids.map((id) => ({ id })),
    transitions: transitions.map(([from, to]) => ({ from, to })),
    contextBounds: bounds.map((steps, i) => ({ id: `b${i}`, name: `Bound ${i}`, steps })),
  }) as unknown as Workflow;
const size = { width: 200, height: 100 };
const sizes = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, size]));

describe("where the Steps are drawn", () => {
  it("puts Steps without a recorded position in columns by distance from the first Step", () => {
    const at = autoLayout(
      wf(
        ["a", "b", "c", "d"],
        [
          ["a", "b"],
          ["a", "c"],
          ["b", "d"],
        ],
      ),
    );
    expect(at.a).toEqual({ x: 0, y: 0 });
    expect(at.b.x).toBe(at.c.x);
    expect(at.c.y).toBeGreaterThan(at.b.y);
    expect(at.d.x).toBeGreaterThan(at.b.x);
  });

  it("prefers a position the Workflow records, and leaves an editor's Steps where they are", () => {
    const w = withLayout(wf(["a", "b"], [["a", "b"]]), { a: { x: 7, y: 9 } });
    expect(stepPositions(w, {}, false).a).toEqual({ x: 7, y: 9 });
    expect(stepPositions(w, {}, false).b).toEqual(autoLayout(w).b);
  });

  it("settles the Steps of a Run's graph that overlap, but only once their sizes are known", () => {
    const w = withLayout(wf(["a", "b"]), { a: { x: 0, y: 0 }, b: { x: 20, y: 10 } });
    expect(stepPositions(w, {}, true)).toEqual({ a: { x: 0, y: 0 }, b: { x: 20, y: 10 } });
    const { a, b } = stepPositions(w, sizes(["a", "b"]), true);
    const apart =
      a.x + size.width <= b.x || b.x + size.width <= a.x || a.y + size.height <= b.y || b.y + size.height <= a.y;
    expect(apart).toBe(true);
  });

  it("draws nothing different with no layout to add", () => {
    const w = wf(["a"]);
    expect(withLayout(w, undefined)).toBe(w);
  });
});

describe("the shape drawn round a Context Bound", () => {
  const w = wf(["a", "b", "c"], [], [["a", "b"]]);
  const positions = { a: { x: 0, y: 0 }, b: { x: 300, y: 0 }, c: { x: 900, y: 500 } };

  it("is a box round the Steps in it, with room above for its name, and none round a Step outside", () => {
    const [bound, ...more] = boundGeometries(w, positions, sizes(["a", "b", "c"]));
    expect(more).toEqual([]);
    expect(bound).toMatchObject({ id: "b0", name: "Bound 0" });
    expect(bound!.position.x).toBeLessThanOrEqual(-BOUND_PAD);
    expect(bound!.position.y).toBeLessThanOrEqual(-BOUND_PAD - BOUND_LABEL_ROOM);
    expect(bound!.position.x + bound!.width).toBeGreaterThanOrEqual(500 + BOUND_PAD);
    expect(bound!.position.y + bound!.height).toBeGreaterThanOrEqual(100 + BOUND_PAD);
  });

  it("draws its outline and name tag in the box's own coordinates", () => {
    const [bound] = boundGeometries(w, positions, sizes(["a", "b", "c"]));
    for (const p of bound!.points) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
    }
    expect(bound!.labelAt.y).toBeLessThan(BOUND_LABEL_ROOM);
  });

  it("takes a Step not measured yet to have the unmeasured size", () => {
    const [bound] = boundGeometries(w, positions, {});
    expect(bound!.width).toBeGreaterThanOrEqual(300 + UNMEASURED.width + 2 * BOUND_PAD);
  });

  it("has none for a bound whose Steps are gone", () => {
    expect(boundGeometries(wf(["a"], [], [["x", "y"]]), { a: { x: 0, y: 0 } }, {})).toEqual([]);
  });
});

describe("the routes of the Transitions", () => {
  const ids = ["a", "b", "c"];
  const w = wf(ids, [
    ["a", "b"],
    ["b", "c"],
  ]);
  const positions = { a: { x: 0, y: 0 }, b: { x: 400, y: 0 }, c: { x: 800, y: 0 } };

  it("gives each Transition between Steps that are drawn a route, by its edge id", () => {
    const { routes } = transitionRoutes(w, positions, sizes(ids), new Map());
    expect([...routes.keys()]).toEqual([edgeId("a", "b"), edgeId("b", "c")]);
  });

  it("skips a Transition to a Step that is not drawn", () => {
    const missing = { ...w, transitions: [...w.transitions, { from: "a", to: "z" }] } as Workflow;
    expect(transitionRoutes(missing, positions, sizes(ids), new Map()).routes.has(edgeId("a", "z"))).toBe(false);
  });

  it("gives the same routes again when it is given what it last drew", () => {
    const first = transitionRoutes(w, positions, sizes(ids), new Map());
    const again = transitionRoutes(w, positions, sizes(ids), first.routes);
    expect(again.routes).toEqual(first.routes);
  });
});
