import type { Workflow } from "../../engine/workflow-schema.js";
import type { Point, Rect } from "./route.js";

/**
 * Where Steps sit, and the shape of a Context Bound around some of them. Pure: the canvas feeds in the Steps' boxes.
 * Steps never overlap, and a Step outside a Context Bound is never inside the shape drawn around it.
 */

/** The canvas grid, in pixels. Steps snap to it, and a Step is a whole number of cells high. */
export const GRID = 20;
/** The room kept between two Steps, and between a Step and a Context Bound it is not in. */
export const GAP = 2 * GRID;
/** `v` moved to the nearest line of the grid. */
export const snap = (v: number) => Math.round(v / GRID) * GRID;
/** The height of a Step whose content is `natural` tall: up to the next line of the grid. */
export const fitHeight = (natural: number) => Math.max(GRID, Math.ceil(natural / GRID) * GRID);
/** How far a Context Bound's outline stands off the Steps it holds. */
export const BOUND_PAD = 24;

export type Layout = Record<string, Point>;
export type Sizes = Record<string, { width: number; height: number }>;

const inflate = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
});
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** What a Context Bound draws: one convex shape, the hull of its Steps' corners, stood off by BOUND_PAD and rounded. */
export interface BoundShape {
  points: Point[];
}

/** The convex hull of `points`, counter-clockwise (Andrew's monotone chain). */
function convexHull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out.at(-2)!, out.at(-1)!, q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

/** The shape of the bound of `steps`, from where each Step is drawn. */
export function boundShape(_wf: Workflow, steps: string[], rects: Record<string, Rect>): BoundShape {
  const corners = steps
    .filter((id) => rects[id])
    .flatMap((id) => {
      const r = rects[id]!;
      return [
        { x: r.x, y: r.y },
        { x: r.x + r.width, y: r.y },
        { x: r.x + r.width, y: r.y + r.height },
        { x: r.x, y: r.y + r.height },
      ];
    });
  return { points: convexHull(corners) };
}

/** An SVG path around a convex polygon, stood off from it by `pad` with round corners. */
export function hullPath(poly: Point[], pad: number): string {
  const n = poly.length;
  if (n === 0) return "";
  let area = 0;
  for (let i = 0; i < n; i++) area += poly[i]!.x * poly[(i + 1) % n]!.y - poly[(i + 1) % n]!.x * poly[i]!.y;
  const sign = area > 0 ? 1 : -1;
  const edges = poly.map((a, i) => {
    const b = poly[(i + 1) % n]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const normal = { x: (sign * (b.y - a.y)) / len, y: (-sign * (b.x - a.x)) / len };
    return [
      { x: a.x + normal.x * pad, y: a.y + normal.y * pad },
      { x: b.x + normal.x * pad, y: b.y + normal.y * pad },
    ] as const;
  });
  const sweep = sign > 0 ? 1 : 0;
  let d = `M ${edges[0]![0].x} ${edges[0]![0].y}`;
  for (let i = 0; i < n; i++) {
    const [, end] = edges[i]!;
    const [start] = edges[(i + 1) % n]!;
    d += ` L ${end.x} ${end.y} A ${pad} ${pad} 0 0 ${sweep} ${start.x} ${start.y}`;
  }
  return `${d} Z`;
}

/** The horizontal extent of a convex polygon between two heights. */
function extent(poly: Point[], top: number, bottom: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i]!, poly[(i + 1) % poly.length]!];
    for (const y of [top, bottom]) {
      if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) {
        const x = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
    }
    if (a.y >= top && a.y <= bottom) [lo, hi] = [Math.min(lo, a.x), Math.max(hi, a.x)];
  }
  return lo <= hi ? [lo, hi] : null;
}

/** The shape as boxes, for keeping other Steps out: a stack of bands, each as wide as the shape is there, plus padding. */
export function shapeBoxes(shape: BoundShape): Rect[] {
  if (shape.points.length === 0) return [];
  const [top, bottom] = [Math.min(...shape.points.map((p) => p.y)), Math.max(...shape.points.map((p) => p.y))];
  const out: Rect[] = [];
  const BAND = 16;
  for (let y = top - BOUND_PAD; y < bottom + BOUND_PAD; y += BAND) {
    // The shape stood off by the padding is at least as wide as the hull anywhere within the padding of this band.
    const span = extent(shape.points, Math.max(top, y - BOUND_PAD), Math.min(bottom, y + BAND + BOUND_PAD));
    if (span) out.push({ x: span[0] - BOUND_PAD, y, width: span[1] - span[0] + 2 * BOUND_PAD, height: BAND });
  }
  return out;
}

/** The nearest spot to `rect` where it overlaps none of `blocked`: beside one of them, or where it already is. */
export function nearestFree(rect: Rect, blocked: Rect[]): Point {
  const free = (p: Point) => !blocked.some((b) => overlaps({ ...rect, ...p }, b));
  if (free(rect)) return { x: rect.x, y: rect.y };
  // Beside a blocked box, on the grid: rounded away from it, so the box is still cleared.
  const before = (v: number) => Math.floor(v / GRID) * GRID;
  const after = (v: number) => Math.ceil(v / GRID) * GRID;
  const xs = [rect.x, ...blocked.flatMap((b) => [before(b.x - rect.width), after(b.x + b.width)])];
  const ys = [rect.y, ...blocked.flatMap((b) => [before(b.y - rect.height), after(b.y + b.height)])];
  let best: Point | undefined;
  let bestDistance = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const d = Math.hypot(x - rect.x, y - rect.y);
      if (d < bestDistance && free({ x, y })) {
        best = { x, y };
        bestDistance = d;
      }
    }
  }
  return best ?? { x: Math.max(...blocked.map((b) => b.x + b.width)), y: rect.y };
}

/**
 * The Steps moved so that none overlaps another, or sits in the shape of a Context Bound it is not in. `first` are
 * settled before the others, so they are the ones to move aside. Only Steps that are in the way move; the rest stay
 * where the Designer put them. Returns every Step's position and which of them moved.
 */
export function settle(
  wf: Workflow,
  positions: Layout,
  sizes: Sizes,
  first: string[] = [],
): { positions: Layout; moved: string[] } {
  const at: Layout = { ...positions };
  const moved = new Set<string>();
  const ids = wf.steps.map((s) => s.id).filter((id) => at[id] && sizes[id]);
  const order = [...first.filter((id) => ids.includes(id)), ...ids.filter((id) => !first.includes(id))];
  const rect = (id: string): Rect => ({ ...at[id]!, ...sizes[id]! });
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const id of order) {
      const mine = wf.contextBounds?.find((b) => b.steps.includes(id));
      const blocked: Rect[] = [];
      for (const other of ids) {
        if (other === id) continue;
        const theirs = wf.contextBounds?.find((b) => b.steps.includes(other));
        // A Step in a bound is held clear of Steps outside it by the bound's padding too.
        blocked.push(inflate(rect(other), mine && theirs !== mine ? BOUND_PAD + GAP / 2 : GAP / 2));
      }
      const rects = Object.fromEntries(ids.map((s) => [s, rect(s)]));
      for (const b of wf.contextBounds ?? []) {
        if (b.steps.includes(id)) continue;
        blocked.push(...shapeBoxes(boundShape(wf, b.steps, rects)).map((r) => inflate(r, GAP / 2)));
      }
      const here = rect(id);
      const spot = nearestFree(here, blocked);
      if (spot.x !== here.x || spot.y !== here.y) {
        at[id] = spot;
        moved.add(id);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { positions: at, moved: [...moved] };
}
