/** A box on the canvas, in flow coordinates. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

/** How far a Transition keeps from every Step box. */
export const CLEARANCE = 16;
/** Cost of one bend, in pixels of length: a longer line with fewer bends reads better. */
const BEND = 60;

type Box = { left: number; right: number; top: number; bottom: number };
const inflate = (r: Rect, by: number): Box => ({
  left: r.x - by,
  right: r.x + r.width + by,
  top: r.y - by,
  bottom: r.y + r.height + by,
});
const strictlyInside = (p: Point, b: Box) => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom;
/** Whether an axis-aligned segment passes through the inside of a box (running along its edge is allowed). */
function crosses(a: Point, b: Point, box: Box): boolean {
  if (a.y === b.y) {
    const [x1, x2] = a.x < b.x ? [a.x, b.x] : [b.x, a.x];
    return a.y > box.top && a.y < box.bottom && x2 > box.left && x1 < box.right;
  }
  const [y1, y2] = a.y < b.y ? [a.y, b.y] : [b.y, a.y];
  return a.x > box.left && a.x < box.right && y2 > box.top && y1 < box.bottom;
}

const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
/** Every value, plus the midpoint between each neighbouring pair, so a line can run down the middle of a gap. */
function withMidpoints(values: number[]): number[] {
  const v = sortedUnique(values);
  const mids = v.slice(1).map((x, i) => (x + v[i]!) / 2);
  return sortedUnique([...v, ...mids]);
}

/** Drops points that sit on a straight run, keeping only the corners. */
function corners(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (last && last.x === p.x && last.y === p.y) continue;
    const prev = out.at(-2);
    if (prev && last && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

/**
 * An orthogonal line from the right side of `from` to the left side of `to` that never passes over or under any box in
 * `boxes` (which include `from` and `to`), keeping CLEARANCE away from them. It leaves and arrives horizontally. When
 * boxes overlap so that no such line exists, the boxes in the way at either end are ignored, and failing that the line
 * is drawn without avoiding anything.
 */
export function routeTransition(from: Rect, to: Rect, boxes: Rect[], previous?: Point[]): Point[] {
  const start: Point = { x: from.x + from.width, y: from.y + from.height / 2 };
  const end: Point = { x: to.x, y: to.y + to.height / 2 };
  const stubStart: Point = { x: start.x + CLEARANCE, y: start.y };
  const stubEnd: Point = { x: end.x - CLEARANCE, y: end.y };
  const all = boxes.map((b) => inflate(b, CLEARANCE));
  // The stubs sit on their own Step's margin. A Step overlapping that margin can't be avoided, so it is left out.
  const avoid = all.filter((b) => !strictlyInside(stubStart, b) && !strictlyInside(stubEnd, b));
  const path = search(stubStart, stubEnd, avoid) ?? search(stubStart, stubEnd, []);
  const route = corners([start, ...(path ?? [stubStart, { x: stubStart.x, y: stubEnd.y }, stubEnd]), end]);
  if (!previous) return route;
  // Dragging a Step across the line would flip it from one side to the other and back. It stays on the side it was
  // on, unless the other side is much shorter.
  const middle = (start.y + end.y) / 2;
  const was = sideOf(previous, middle);
  const now = sideOf(route, middle);
  if (!was || !now || was === now) return route;
  const FAR = 1e6;
  const blocker: Box =
    now < 0
      ? { left: stubStart.x, right: stubEnd.x, top: -FAR, bottom: Math.min(start.y, end.y) }
      : { left: stubStart.x, right: stubEnd.x, top: Math.max(start.y, end.y), bottom: FAR };
  const kept = search(stubStart, stubEnd, [...avoid, blocker]);
  if (!kept) return route;
  const stuck = corners([start, ...kept, end]);
  return length(stuck) <= length(route) + STICKY ? stuck : route;
}

/** How much longer a Transition may be to stay on the side of a Step it is already on. */
const STICKY = 300;
const length = (points: Point[]) =>
  points.slice(1).reduce((sum, p, n) => sum + Math.abs(p.x - points[n]!.x) + Math.abs(p.y - points[n]!.y), 0);
/** Which side of `middle` a route bends furthest to: -1 above, 1 below, 0 if it does not bend. */
function sideOf(route: Point[], middle: number): -1 | 0 | 1 {
  let far = 0;
  for (const p of route.slice(1, -1)) if (Math.abs(p.y - middle) > Math.abs(far)) far = p.y - middle;
  return far < 0 ? -1 : far > 0 ? 1 : 0;
}

const DIRS = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
] as const;

/** A* over the grid made by every box edge and the two end points, with a cost for each bend. */
function search(from: Point, to: Point, boxes: Box[]): Point[] | null {
  const xs = withMidpoints([from.x, to.x, ...boxes.flatMap((b) => [b.left, b.right])]);
  const ys = withMidpoints([from.y, to.y, ...boxes.flatMap((b) => [b.top, b.bottom])]);
  const W = xs.length;
  const H = ys.length;
  const at = (i: number, j: number): Point => ({ x: xs[i]!, y: ys[j]! });
  const free = (i: number, j: number) => !boxes.some((b) => strictlyInside(at(i, j), b));
  const si = xs.indexOf(from.x);
  const sj = ys.indexOf(from.y);
  const ti = xs.indexOf(to.x);
  const tj = ys.indexOf(to.y);
  // A state is a grid point and the direction the line arrived in.
  const key = (i: number, j: number, d: number) => (j * W + i) * 4 + d;
  const best = new Map<number, number>();
  const came = new Map<number, number>();
  const open: { k: number; i: number; j: number; d: number; g: number; f: number }[] = [];
  const h = (i: number, j: number) => Math.abs(xs[i]! - to.x) + Math.abs(ys[j]! - to.y);
  // The line leaves heading right.
  const k0 = key(si, sj, 0);
  best.set(k0, 0);
  open.push({ k: k0, i: si, j: sj, d: 0, g: 0, f: h(si, sj) });
  while (open.length) {
    let m = 0;
    for (let n = 1; n < open.length; n++) if (open[n]!.f < open[m]!.f) m = n;
    const cur = open.splice(m, 1)[0]!;
    if (cur.g > (best.get(cur.k) ?? Infinity)) continue;
    if (cur.i === ti && cur.j === tj) {
      const out: Point[] = [];
      for (let k: number | undefined = cur.k; k !== undefined; k = came.get(k)) {
        const cell = Math.floor(k / 4);
        out.push(at(cell % W, Math.floor(cell / W)));
      }
      return out.reverse();
    }
    for (let d = 0; d < 4; d++) {
      const ni = cur.i + DIRS[d]!.dx;
      const nj = cur.j + DIRS[d]!.dy;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H || !free(ni, nj)) continue;
      if (boxes.some((b) => crosses(at(cur.i, cur.j), at(ni, nj), b))) continue;
      let g = cur.g + Math.abs(xs[ni]! - xs[cur.i]!) + Math.abs(ys[nj]! - ys[cur.j]!);
      if (d !== cur.d) g += BEND;
      // The line arrives heading right, into the left side of its target.
      if (ni === ti && nj === tj && d !== 0) g += BEND;
      const nk = key(ni, nj, d);
      if (g >= (best.get(nk) ?? Infinity)) continue;
      best.set(nk, g);
      came.set(nk, cur.k);
      open.push({ k: nk, i: ni, j: nj, d, g, f: g + h(ni, nj) });
    }
  }
  return null;
}

/** An SVG path through the points, with its corners rounded. */
export function roundedPath(points: Point[], radius = 8): string {
  if (points.length === 0) return "";
  let d = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let n = 1; n < points.length - 1; n++) {
    const [a, b, c] = [points[n - 1]!, points[n]!, points[n + 1]!];
    const r = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const toward = (p: Point, q: Point) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { x: p.x + ((q.x - p.x) / len) * r, y: p.y + ((q.y - p.y) / len) * r };
    };
    const p1 = toward(b, a);
    const p2 = toward(b, c);
    d += ` L ${p1.x} ${p1.y} Q ${b.x} ${b.y} ${p2.x} ${p2.y}`;
  }
  const last = points.at(-1)!;
  return `${d} L ${last.x} ${last.y}`;
}

/** The middle of the longest segment: where a Transition's label goes. */
export function labelPoint(points: Point[]): Point {
  let best = { len: -1, at: points[0] ?? { x: 0, y: 0 } };
  for (let n = 1; n < points.length; n++) {
    const [a, b] = [points[n - 1]!, points[n]!];
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (len > best.len) best = { len, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }
  return best.at;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * The route a glide shows at progress `t` (0 to 1) from `from` to `to`. The two ends are always those of `to`, so a
 * line stays on its Steps' handles; only the bends in between move. When the routes have different numbers of bends,
 * the shorter one repeats its last bend (or, with none, its start) until they match.
 */
export function blendRoutes(from: Point[], to: Point[], t: number): Point[] {
  if (to.length < 2 || from.length < 2 || t >= 1) return to;
  const a = from.slice(1, -1);
  const b = to.slice(1, -1);
  const pad = (bends: Point[], n: number, fallback: Point) =>
    bends.length >= n ? bends : [...bends, ...Array.from({ length: n - bends.length }, () => bends.at(-1) ?? fallback)];
  const n = Math.max(a.length, b.length);
  const [pa, pb] = [pad(a, n, to[0]!), pad(b, n, to[0]!)];
  const bends = pa.map((p, i) => ({ x: lerp(p.x, pb[i]!.x, t), y: lerp(p.y, pb[i]!.y, t) }));
  return [to[0]!, ...bends, to.at(-1)!];
}

/** A change of route that is too big to follow as it happens, such as flipping to the other side of a Step. */
const JUMP = 48;
/** Whether a route replaces `before` with something different in kind, not just a Step nudged a little. */
export function isRouteJump(before: Point[], after: Point[]): boolean {
  if (before.length !== after.length) return true;
  return before.some((p, i) => Math.hypot(p.x - after[i]!.x, p.y - after[i]!.y) > JUMP);
}
