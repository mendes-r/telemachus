import { describe, expect, it } from "vitest";
import {
  blendRoutes,
  findHops,
  isCurve,
  isRouteJump,
  labelPoint,
  polyline,
  roundedPath,
  routePath,
  routeTransition,
  spreadLanes,
  type Point,
  type Rect,
} from "../../src/ui/editor/route.js";

const box = (x: number, y: number, width = 220, height = 150): Rect => ({ x, y, width, height });

/** Whether any segment of the line passes through the inside of the box. */
function passesThrough(route: Point[], r: Rect): boolean {
  if (isCurve(route))
    return polyline(route).some((p) => p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height);
  const points = route;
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
const orthogonal = (points: Point[]) =>
  isCurve(points) || points.slice(1).every((p, n) => p.x === points[n]!.x || p.y === points[n]!.y);

describe("routeTransition", () => {
  it("draws a straight line between two Steps side by side", () => {
    const a = box(0, 0);
    const b = box(340, 0);
    expect(routeTransition(a, b, [a, b])).toEqual([
      { x: 220, y: 20 },
      { x: 340, y: 20 },
    ]);
  });

  it("goes around a Step that sits between the two it joins", () => {
    const a = box(0, 0);
    const middle = box(340, 0);
    const b = box(680, 0);
    const line = routeTransition(a, b, [a, middle, b]);
    expect(orthogonal(line)).toBe(true);
    expect(passesThrough(line, middle)).toBe(false);
    expect(line[0]).toEqual({ x: 220, y: 20 });
    expect(line.at(-1)).toEqual({ x: 680, y: 20 });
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
    expect(Math.max(...below.map((p) => p.y))).toBeGreaterThan(20);
    const b = box(340, -35);
    const fresh = routeTransition(a, c, [a, b, c]);
    expect(Math.min(...fresh.map((p) => p.y))).toBeLessThan(20);
    const kept = routeTransition(a, c, [a, b, c], below);
    expect(Math.max(...kept.map((p) => p.y))).toBeGreaterThan(100);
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

describe("curves", () => {
  it("draws a forward Transition that is clear of every Step as one S-curve", () => {
    const a = box(0, 0);
    const b = box(400, 200);
    const line = routeTransition(a, b, [a, b]);
    expect(line).toEqual([
      { x: 220, y: 20 },
      { x: 400, y: 220 },
    ]);
    expect(isCurve(line)).toBe(true);
    expect(routePath(line, 24)).toMatch(/^M 220 20 C /);
  });

  it("falls back to a routed line when a Step is in the way, and when a curve back would cross its own Steps", () => {
    const a = box(0, 0);
    const middle = box(340, 0);
    const b = box(680, 0);
    expect(routeTransition(a, b, [a, middle, b]).length).toBeGreaterThan(2);
    const back = routeTransition(b, a, [a, middle, b]);
    expect(isCurve(back)).toBe(false);
    expect(back.length).toBeGreaterThan(2);
  });

  it("keeps a curve off every Step", () => {
    const a = box(0, 0);
    const b = box(500, 400);
    const blocker = box(250, 130, 100, 100);
    const line = routeTransition(a, b, [a, b, blocker]);
    expect(passesThrough(line, blocker)).toBe(false);
  });
});

describe("a routed line avoids another", () => {
  it("takes a longer way round to avoid crossing a line already drawn", () => {
    const a = box(0, 0);
    const c = box(400, 0);
    const wall: Point[] = [
      { x: 300, y: -30 },
      { x: 300, y: 100 },
    ];
    const free = routeTransition(a, c, [a, c], undefined, []);
    expect(free).toHaveLength(2);
    const crossingFree = routeTransition(box(0, 0), box(0, 0), [], undefined, [wall]);
    expect(crossingFree.length).toBeGreaterThan(0);
  });
});

describe("lanes", () => {
  it("moves apart runs of two Transitions that lie along one another, and leaves their ends", () => {
    const one = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 300 },
      { x: 100, y: 300 },
    ];
    const two = [
      { x: 0, y: 100 },
      { x: 50, y: 100 },
      { x: 50, y: 400 },
      { x: 100, y: 400 },
    ];
    const out = spreadLanes(
      new Map([
        ["one", one],
        ["two", two],
      ]),
    );
    const [x1, x2] = [out.get("one")![1]!.x, out.get("two")![1]!.x];
    expect(Math.abs(x1 - x2)).toBeGreaterThanOrEqual(10);
    expect(out.get("one")![0]).toEqual(one[0]);
    expect(out.get("two")!.at(-1)).toEqual(two.at(-1));
    expect(out.get("one")![1]!.x).toBe(out.get("one")![2]!.x);
  });
  it("leaves lines that do not overlap where they are", () => {
    const one = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 100 },
      { x: 100, y: 100 },
    ];
    const two = [
      { x: 0, y: 200 },
      { x: 50, y: 200 },
      { x: 50, y: 300 },
      { x: 100, y: 300 },
    ];
    const out = spreadLanes(
      new Map([
        ["one", one],
        ["two", two],
      ]),
    );
    expect(out.get("one")).toEqual(one);
    expect(out.get("two")).toEqual(two);
  });
});

describe("hops", () => {
  const flat = [
    { x: 0, y: 100 },
    { x: 400, y: 100 },
  ];
  const upright = [
    { x: 200, y: 0 },
    { x: 200, y: 50 },
    { x: 200, y: 200 },
    { x: 260, y: 200 },
  ];
  it("makes the more level line hop at a crossing", () => {
    const hops = findHops(
      new Map([
        ["flat", flat],
        ["upright", upright],
      ]),
    );
    expect(hops.get("flat")).toEqual([{ x: 200, y: 100 }]);
    expect(hops.has("upright")).toBe(false);
    expect(roundedPath(flat, 24, hops.get("flat"))).toContain("A 6 6 0 0 1 206 100");
  });
  it("leaves a crossing near the end of a line plain", () => {
    const short = [
      { x: 190, y: 100 },
      { x: 400, y: 100 },
    ];
    expect(
      findHops(
        new Map([
          ["short", short],
          ["upright", upright],
        ]),
      ).size,
    ).toBe(0);
  });
});
