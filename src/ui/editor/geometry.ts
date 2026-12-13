/**
 * Where everything of a Workflow's graph is drawn: its Steps, the shape around each Context Bound and the route of
 * each Transition. Pure, so the canvas only draws what it is given and the placement can be tested without React Flow.
 */
import type { Workflow } from "../../engine/workflow-schema.js";
import { BOUND_PAD, boundShape, settle, type Layout, type Sizes } from "./layout.js";
import { findHops, routeTransition, spreadLanes, type Point, type Rect } from "./route.js";

/** The size a Step is taken to have before it has been measured. */
export const UNMEASURED = { width: 220, height: 160 };

/** Room above a Context Bound's outline for its name. */
export const BOUND_LABEL_ROOM = 28;

export const edgeId = (from: string, to: string) => `${from}->${to}`;

/** Where a Step is drawn when the file records no position: columns by distance from the first Step. */
export function autoLayout(wf: Workflow): Layout {
  const depth = new Map<string, number>();
  const queue = [wf.steps[0]?.id].filter((x): x is string => !!x);
  if (queue[0]) depth.set(queue[0], 0);
  for (let i = 0; i < queue.length; i++) {
    for (const t of wf.transitions) {
      if (t.from === queue[i] && !depth.has(t.to)) {
        depth.set(t.to, depth.get(queue[i]!)! + 1);
        queue.push(t.to);
      }
    }
  }
  const rows = new Map<number, number>();
  const out: Layout = {};
  for (const s of wf.steps) {
    const d = depth.get(s.id) ?? Math.max(0, ...depth.values()) + 1;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    out[s.id] = { x: d * 340, y: row * 220 };
  }
  return out;
}

/** The Workflow with some Steps drawn elsewhere. */
export const withLayout = (wf: Workflow, layout: Workflow["layout"]): Workflow =>
  layout ? { ...wf, layout: { ...wf.layout, ...layout } } : wf;

/**
 * Where each Step is drawn: where the file puts it, or by `autoLayout`. A Run's graph is never edited, so with
 * `readOnly` its Steps are settled as they are drawn. An editor settles them in the Workflow, when it is opened and
 * when a Step is dropped, so nothing moves while a Step is dragged.
 */
export function stepPositions(wf: Workflow, sizes: Sizes, readOnly: boolean): Layout {
  const placed = { ...autoLayout(wf), ...wf.layout };
  return readOnly ? settle(wf, placed, sizes).positions : placed;
}

const rectsOf = (wf: Workflow, positions: Layout, sizes: Sizes) =>
  new Map<string, Rect>(wf.steps.map((s) => [s.id, { ...positions[s.id]!, ...(sizes[s.id] ?? UNMEASURED) }]));

/** A Context Bound's box and what is drawn in it, in the graph's coordinates; `points` and `labelAt` in the box's own. */
export interface BoundGeometry {
  id: string;
  name: string | undefined;
  position: Point;
  width: number;
  height: number;
  /** Where the name tag sits: above the outline, at the left end of its top. */
  labelAt: Point;
  /** The outline: the corners of its Steps' hull. */
  points: Point[];
}

/** Each Context Bound as a box derived from where its Steps are drawn now; nothing of it is stored. */
export function boundGeometries(wf: Workflow, positions: Layout, sizes: Sizes): BoundGeometry[] {
  const rects = rectsOf(wf, positions, sizes);
  return (wf.contextBounds ?? []).flatMap((b) => {
    const members = b.steps.filter((id) => positions[id]);
    if (members.length === 0) return [];
    const shape = boundShape(wf, members, Object.fromEntries(members.map((id) => [id, rects.get(id)!])));
    const left = Math.min(...shape.points.map((p) => p.x)) - BOUND_PAD;
    const top = Math.min(...shape.points.map((p) => p.y)) - BOUND_PAD - BOUND_LABEL_ROOM;
    const right = Math.max(...shape.points.map((p) => p.x)) + BOUND_PAD;
    const bottom = Math.max(...shape.points.map((p) => p.y)) + BOUND_PAD;
    const local = (p: Point): Point => ({ x: p.x - left, y: p.y - top });
    const highest = shape.points.reduce((a, p) => (p.y < a.y || (p.y === a.y && p.x < a.x) ? p : a));
    return [
      {
        id: b.id,
        name: b.name,
        position: { x: left, y: top },
        width: right - left,
        height: bottom - top,
        labelAt: local({ x: highest.x, y: highest.y - BOUND_PAD - BOUND_LABEL_ROOM + 4 }),
        points: shape.points.map(local),
      },
    ];
  });
}

/**
 * Every Transition routed around every Step, from where the Steps are now and the sizes they were drawn at. `previous`
 * are the routes last drawn, so a Transition keeps its side of a Step while that Step is dragged across it.
 */
export function transitionRoutes(
  wf: Workflow,
  positions: Layout,
  sizes: Sizes,
  previous: ReadonlyMap<string, Point[]>,
): { routes: Map<string, Point[]>; hops: Map<string, Point[]> } {
  const rects = rectsOf(wf, positions, sizes);
  const all = [...rects.values()];
  // Each Transition is routed knowing the ones before it, so it keeps clear of them where it can.
  const drawn = new Map<string, Point[]>();
  for (const t of wf.transitions) {
    if (!rects.has(t.from) || !rects.has(t.to)) continue;
    const id = edgeId(t.from, t.to);
    drawn.set(id, routeTransition(rects.get(t.from)!, rects.get(t.to)!, all, previous.get(id), [...drawn.values()]));
  }
  const routes = spreadLanes(drawn);
  return { routes, hops: findHops(routes) };
}
