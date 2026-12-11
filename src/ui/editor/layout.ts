import type { Workflow } from "../../engine/workflow-schema.js";
import type { Point, Rect } from "./route.js";

/**
 * Where Steps sit, and the shape of a Context Bound around some of them. Pure: the canvas feeds in the Steps' boxes.
 * Steps never overlap, and a Step outside a Context Bound is never inside the shape drawn around it.
 */

/** The room kept between two Steps, and between a Step and a Context Bound it is not in. */
export const GAP = 32;
/** How far a Context Bound's outline stands off the Steps it holds. */
export const BOUND_PAD = 24;
/** Half the width of the neck that joins two Steps of a Context Bound along a Transition. */
export const BRIDGE_PAD = 16;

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
const centre = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** What a Context Bound draws: a padded box around each Step, and a neck along each Transition between its Steps. */
export interface BoundShape {
  boxes: Rect[];
  necks: [Point, Point][];
}

/** The shape of the bound of `steps`, from where each Step is drawn. */
export function boundShape(wf: Workflow, steps: string[], rects: Record<string, Rect>): BoundShape {
  const inside = steps.filter((id) => rects[id]);
  return {
    boxes: inside.map((id) => inflate(rects[id]!, BOUND_PAD)),
    necks: wf.transitions
      .filter((t) => inside.includes(t.from) && inside.includes(t.to) && t.from !== t.to)
      .map((t) => [centre(rects[t.from]!), centre(rects[t.to]!)] as [Point, Point]),
  };
}

/** The shape as boxes, for keeping other Steps out: each neck becomes a row of small squares. */
export function shapeBoxes(shape: BoundShape): Rect[] {
  const out = [...shape.boxes];
  for (const [a, b] of shape.necks) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / BRIDGE_PAD));
    for (let i = 0; i <= n; i++) {
      const [x, y] = [a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n];
      out.push({ x: x - BRIDGE_PAD, y: y - BRIDGE_PAD, width: 2 * BRIDGE_PAD, height: 2 * BRIDGE_PAD });
    }
  }
  return out;
}

/** The nearest spot to `rect` where it overlaps none of `blocked`: beside one of them, or where it already is. */
export function nearestFree(rect: Rect, blocked: Rect[]): Point {
  const free = (p: Point) => !blocked.some((b) => overlaps({ ...rect, ...p }, b));
  if (free(rect)) return { x: rect.x, y: rect.y };
  const xs = [rect.x, ...blocked.flatMap((b) => [b.x - rect.width, b.x + b.width])];
  const ys = [rect.y, ...blocked.flatMap((b) => [b.y - rect.height, b.y + b.height])];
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
