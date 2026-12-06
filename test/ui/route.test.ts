import { describe, expect, it } from "vitest";
import { labelPoint, roundedPath, routeTransition, type Point, type Rect } from "../../src/ui/editor/route.js";

const box = (x: number, y: number, width = 220, height = 150): Rect => ({ x, y, width, height });

/** Whether any segment of the line passes through the inside of the box. */
function passesThrough(points: Point[], r: Rect): boolean {
  for (let n = 1; n < points.length; n++) {
    const [a, b] = [points[n - 1]!, points[n]!];
    if (a.y === b.y) {
      const [x1, x2] = a.x < b.x ? [a.x, b.x] : [b.x, a.x];
      if (a.y > r.y && a.y < r.y + r.height && x2 > r.x && x1 < r.x + r.width) return true;
    } else {
      const [y1, y2] = a.y < b.y ? [a.y, b.y] : [b.y, a.y];
      if (a.x > r.x && a.x < r.x + r.width && y2 > r.y && y1 < r.y + r.height) return true;
    }
  }
  return false;
}
const orthogonal = (points: Point[]) => points.slice(1).every((p, n) => p.x === points[n]!.x || p.y === points[n]!.y);

describe("routeTransition", () => {
  it("draws a straight line between two Steps side by side", () => {
    const a = box(0, 0);
    const b = box(340, 0);
    expect(routeTransition(a, b, [a, b])).toEqual([
      { x: 220, y: 75 },
      { x: 340, y: 75 },
    ]);
  });

  it("goes around a Step that sits between the two it joins", () => {
    const a = box(0, 0);
    const middle = box(340, 0);
    const b = box(680, 0);
    const line = routeTransition(a, b, [a, middle, b]);
    expect(orthogonal(line)).toBe(true);
    expect(passesThrough(line, middle)).toBe(false);
    expect(line[0]).toEqual({ x: 220, y: 75 });
    expect(line.at(-1)).toEqual({ x: 680, y: 75 });
  });

  it("goes around both Steps when the target is behind the source", () => {
    const a = box(400, 0);
    const b = box(0, 0);
    const line = routeTransition(a, b, [a, b]);
    expect(orthogonal(line)).toBe(true);
    expect(passesThrough(line, a)).toBe(false);
    expect(passesThrough(line, b)).toBe(false);
  });

  it("never passes over or under a Step, wherever the Steps are", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let trial = 0; trial < 200; trial++) {
      // Steps on a loose grid, never overlapping one another or each other's margin.
      const cells = new Set<number>();
      while (cells.size < 5) cells.add(Math.floor(random() * 16));
      const steps = [...cells].map((c) => box((c % 4) * 300 + random() * 30, Math.floor(c / 4) * 230 + random() * 30));
      const [from, to] = [steps[0]!, steps[1]!];
      const line = routeTransition(from, to, steps);
      expect(orthogonal(line)).toBe(true);
      for (const s of steps) expect(passesThrough(line, s), JSON.stringify({ steps, line })).toBe(false);
    }
  });

  it("still draws a line when Steps overlap", () => {
    const a = box(0, 0);
    const b = box(100, 50);
    expect(routeTransition(a, b, [a, b]).length).toBeGreaterThan(1);
  });
});

describe("roundedPath and labelPoint", () => {
  it("rounds corners and puts the label on the longest run", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 20 },
    ];
    expect(roundedPath(line)).toMatch(/^M 0 0 L 92 0 Q 100 0 100 8 L 100 20$/);
    expect(labelPoint(line)).toEqual({ x: 50, y: 0 });
  });
});

describe("a Transition dragged past a Step", () => {
  it("stays on the side it was on while the other side is not much shorter", () => {
    const a = box(0, 0);
    const c = box(680, 0);
    const below = routeTransition(a, c, [a, box(340, -80), c]);
    expect(Math.max(...below.map((p) => p.y))).toBeGreaterThan(75);
    const b = box(340, 25);
    const fresh = routeTransition(a, c, [a, b, c]);
    expect(Math.min(...fresh.map((p) => p.y))).toBeLessThan(75);
    const kept = routeTransition(a, c, [a, b, c], below);
    expect(Math.max(...kept.map((p) => p.y))).toBeGreaterThan(150);
    expect(passesThrough(kept, b)).toBe(false);
  });
  it("gives the side up when the other is much shorter", () => {
    const a = box(0, 0);
    const c = box(680, 0);
    const below = routeTransition(a, c, [a, box(340, -80), c]);
    const moved = routeTransition(a, c, [a, box(340, 400), c], below);
    expect(Math.max(...moved.map((p) => p.y))).toBeLessThan(150);
  });
});
