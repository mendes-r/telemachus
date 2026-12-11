import { describe, expect, it } from "vitest";
import { boundShape, fitHeight, nearestFree, settle, shapeBoxes, snap } from "../../src/ui/editor/layout.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";

const wf = (ids: string[], transitions: [string, string][] = [], bounds: string[][] = []): Workflow =>
  ({
    name: "w",
    steps: ids.map((id) => ({ id })),
    transitions: transitions.map(([from, to]) => ({ from, to })),
    contextBounds: bounds.map((steps, i) => ({ id: `b${i}`, steps })),
  }) as unknown as Workflow;
const size = { width: 220, height: 150 };
const sizes = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, size]));
const overlap = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.x < b.x + size.width && b.x < a.x + size.width && a.y < b.y + size.height && b.y < a.y + size.height;

describe("nearestFree", () => {
  it("leaves a free box where it is, and moves a blocked one the shortest way", () => {
    const r = { x: 0, y: 0, width: 100, height: 100 };
    expect(nearestFree(r, [{ x: 500, y: 0, width: 100, height: 100 }])).toEqual({ x: 0, y: 0 });
    expect(nearestFree(r, [{ x: 40, y: 0, width: 100, height: 100 }])).toEqual({ x: -60, y: 0 });
  });
});

describe("settle", () => {
  it("moves the Step that was dropped off the one it landed on, and nothing else", () => {
    const w = wf(["a", "b", "c"]);
    const at = { a: { x: 0, y: 0 }, b: { x: 600, y: 0 }, c: { x: 50, y: 20 } };
    const out = settle(w, at, sizes(["a", "b", "c"]), ["c"]);
    expect(out.moved).toEqual(["c"]);
    expect(overlap(out.positions.a!, out.positions.c!)).toBe(false);
    expect(out.positions.a).toEqual(at.a);
    expect(out.positions.b).toEqual(at.b);
  });

  it("spreads Steps that overlap when a file is opened", () => {
    const ids = ["a", "b", "c"];
    const out = settle(wf(ids), { a: { x: 0, y: 0 }, b: { x: 10, y: 10 }, c: { x: 20, y: 20 } }, sizes(ids));
    for (const [p, q] of [
      ["a", "b"],
      ["a", "c"],
      ["b", "c"],
    ] as const) {
      expect(overlap(out.positions[p]!, out.positions[q]!)).toBe(false);
    }
  });

  it("keeps a Step that is not in a Context Bound out of its shape, gap between its Steps included", () => {
    const ids = ["a", "b", "x"];
    const w = wf(ids, [["a", "b"]], [["a", "b"]]);
    // x sits in the gap between the two Steps of the bound.
    const at = { a: { x: 0, y: 0 }, b: { x: 560, y: 0 }, x: { x: 280, y: 10 } };
    const out = settle(w, at, sizes(ids), ["x"]);
    expect(out.moved).toEqual(["x"]);
    const rects = Object.fromEntries(ids.map((id) => [id, { ...out.positions[id]!, ...size }]));
    const shape = shapeBoxes(boundShape(w, ["a", "b"], rects));
    const x = rects.x!;
    const hit = shape.some(
      (r) => r.x < x.x + x.width && x.x < r.x + r.width && r.y < x.y + x.height && x.y < r.y + r.height,
    );
    expect(hit).toBe(false);
  });
});

describe("the grid", () => {
  it("rounds a Step's height up to a whole number of cells, and positions to the nearest line", () => {
    expect(fitHeight(151)).toBe(160);
    expect(fitHeight(160)).toBe(160);
    expect(fitHeight(161)).toBe(180);
    expect(snap(29)).toBe(20);
    expect(snap(31)).toBe(40);
  });

  it("moves a Step to a spot on the grid", () => {
    const spot = nearestFree({ x: 0, y: 0, width: 220, height: 160 }, [{ x: 37, y: 3, width: 100, height: 100 }]);
    expect(spot.x % 20).toBe(0);
    expect(spot.y % 20).toBe(0);
  });
});
