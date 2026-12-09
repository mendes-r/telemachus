import { describe, expect, it } from "vitest";
import {
  blendRoutes,
  isRouteJump,
  labelPoint,
  roundedPath,
  routeTransition,
  type Point,
  type Rect,
} from "../../src/ui/editor/route.js";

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

describe("blendRoutes", () => {
  const p = (x: number, y: number): Point => ({ x, y });
  const from = [p(0, 0), p(10, 0), p(10, -100), p(90, -100), p(90, 0), p(100, 0)];
  const to = [p(0, 0), p(10, 0), p(10, 100), p(90, 100), p(90, 0), p(100, 0)];

  it("starts at the old bends and ends at the new route", () => {
    expect(blendRoutes(from, to, 0)).toEqual(from);
    expect(blendRoutes(from, to, 1)).toEqual(to);
  });
  it("moves the bends part of the way in between, keeping the ends", () => {
    const mid = blendRoutes(from, to, 0.5);
    expect(mid[2]).toEqual(p(10, 0));
    expect(mid[0]).toEqual(p(0, 0));
    expect(mid.at(-1)).toEqual(p(100, 0));
  });
  it("takes its ends from the new route, even when the old one ended elsewhere", () => {
    const moved = to.map((q) => ({ x: q.x, y: q.y + 20 }));
    const mid = blendRoutes(from, moved, 0.3);
    expect(mid[0]).toEqual(moved[0]);
    expect(mid.at(-1)).toEqual(moved.at(-1));
  });
  it("blends routes with different numbers of bends", () => {
    const straight = [p(0, 0), p(100, 0)];
    for (const t of [0, 0.5, 1]) {
      const a = blendRoutes(straight, to, t);
      const b = blendRoutes(to, straight, t);
      expect(a[0]).toEqual(p(0, 0));
      expect(a.at(-1)).toEqual(p(100, 0));
      expect(a.length).toBe(to.length);
      expect(b.length).toBe(t >= 1 ? 2 : to.length);
      expect(b.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
    }
  });
});

describe("isRouteJump", () => {
  const line = (y: number): Point[] => [
    { x: 0, y: 0 },
    { x: 10, y },
    { x: 20, y },
    { x: 30, y: 0 },
  ];
  it("follows a small move and glides a big one", () => {
    expect(isRouteJump(line(0), line(5))).toBe(false);
    expect(isRouteJump(line(-100), line(100))).toBe(true);
    expect(isRouteJump(line(0), line(0).slice(1))).toBe(true);
  });
});
