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

/** How far below the top of a Step box its input and output points are: the middle of its title. */
export const HANDLE_Y = 20;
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
export function routeTransition(
  from: Rect,
  to: Rect,
  boxes: Rect[],
  previous?: Point[],
  used: Point[][] = [],
): Point[] {
  const start: Point = { x: from.x + from.width, y: from.y + HANDLE_Y };
  const end: Point = { x: to.x, y: to.y + HANDLE_Y };
  // A Transition whose curve is clear of every Step is drawn as that smooth curve, as n8n draws it, forward or back.
  if (end.y !== start.y && curveIsClear(start, end, boxes, from, to)) return [start, end];
  if (end.y === start.y && end.x - start.x >= MIN_CURVE && curveIsClear(start, end, boxes, from, to))
    return [start, end];
  const stubStart: Point = { x: start.x + CLEARANCE, y: start.y };
  const stubEnd: Point = { x: end.x - CLEARANCE, y: end.y };
  const all = boxes.map((b) => inflate(b, CLEARANCE));
  // The stubs sit on their own Step's margin. A Step overlapping that margin can't be avoided, so it is left out.
  const avoid = all.filter((b) => !strictlyInside(stubStart, b) && !strictlyInside(stubEnd, b));
  const path = search(stubStart, stubEnd, avoid, used) ?? search(stubStart, stubEnd, [], used);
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
  const kept = search(stubStart, stubEnd, [...avoid, blocker], used);
  if (!kept) return route;
  const stuck = corners([start, ...kept, end]);
  return length(stuck) <= length(route) + STICKY ? stuck : route;
}

/** Cost of crossing another Transition, in pixels of length: a longer way round that crosses nothing reads better. */
const CROSSING = 100;
/** The least horizontal distance a forward curve needs to look like one. */
const MIN_CURVE = 120;

/** How many lines of `used` the grid step a→b crosses. */
function crossingsOf(a: Point, b: Point, used: Point[][]): number {
  let n = 0;
  for (const line of used) {
    for (let k = 1; k < line.length; k++) if (properCross(a, b, line[k - 1]!, line[k]!)) n++;
  }
  return n;
}

/** The control points of the S-curve between two handles: it leaves and arrives horizontally. */
export function curveControls(start: Point, end: Point): [Point, Point] {
  const dx = end.x - start.x;
  // Going back, the curve swings out wide enough to turn round.
  const k =
    dx >= 0 ? Math.max(dx / 2, 40) : Math.min(Math.max((Math.abs(dx) + Math.abs(end.y - start.y)) / 2, 60), 200);
  return [
    { x: start.x + k, y: start.y },
    { x: end.x - k, y: end.y },
  ];
}
const CURVE_STEPS = 32;
/** The S-curve sampled as a polyline: it is what crossings are found on, and what a hop is cut into. */
export function sampleCurve(start: Point, end: Point): Point[] {
  const [c1, c2] = curveControls(start, end);
  return Array.from({ length: CURVE_STEPS + 1 }, (_, i) => {
    const t = i / CURVE_STEPS;
    const u = 1 - t;
    const f = (a: number, b: number, c: number, d: number) =>
      u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
    return { x: f(start.x, c1.x, c2.x, end.x), y: f(start.y, c1.y, c2.y, end.y) };
  });
}
/** A route of two points that are not level is a curve; every other route is made of straight, axis-aligned runs. */
export const isCurve = (route: Point[]) => route.length === 2 && route[0]!.y !== route[1]!.y;
/** The route as a polyline, whatever kind it is. */
export const polyline = (route: Point[]) => (isCurve(route) ? sampleCurve(route[0]!, route[1]!) : route);

function curveIsClear(start: Point, end: Point, boxes: Rect[], from: Rect, to: Rect): boolean {
  const others = boxes
    .filter((b) => b !== from && b !== to && !(sameRect(b, from) || sameRect(b, to)))
    .map((b) => inflate(b, CLEARANCE / 2));
  const own = [inflate(from, 0), inflate(to, 0)];
  return sampleCurve(start, end).every((p) => ![...others, ...own].some((b) => strictlyInside(p, b)));
}
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Whether segments p1-p2 and q1-q2 cross each other, away from their ends. */
function properCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const [d1, d2, d3, d4] = [d(q1, q2, p1), d(q1, q2, p2), d(p1, p2, q1), d(p1, p2, q2)];
  return d1 * d2 < 0 && d3 * d4 < 0;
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
function search(from: Point, to: Point, boxes: Box[], used: Point[][] = []): Point[] | null {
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
      g += CROSSING * crossingsOf(at(cur.i, cur.j), at(ni, nj), used);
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

/** Radius of the bump a Transition makes where it hops over another. */
export const HOP = 6;

/** The unit vector of a→b. */
const unit = (a: Point, b: Point): Point => {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
};
/** An arc from `pre` to `post` that bumps upward, or to the right on a line that runs straight down or up. */
const hopArc = (pre: Point, post: Point): string => {
  const u = unit(pre, post);
  const sweep = Math.abs(u.x) >= Math.abs(u.y) ? (u.x >= 0 ? 1 : 0) : u.y >= 0 ? 0 : 1;
  return `L ${pre.x} ${pre.y} A ${HOP} ${HOP} 0 0 ${sweep} ${post.x} ${post.y}`;
};

/** A straight run from `a` to `b`, cutting a hop where one of `hops` lies on it. */
function run(a: Point, b: Point, hops: Point[]): string {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const u = unit(a, b);
  const on = hops
    .map((h) => ({ h, s: (h.x - a.x) * u.x + (h.y - a.y) * u.y, off: Math.abs((h.x - a.x) * u.y - (h.y - a.y) * u.x) }))
    .filter(({ s, off }) => off < 1.5 && s >= HOP + 2 && s <= len - HOP - 2)
    .sort((p, q) => p.s - q.s);
  let d = "";
  for (const { h } of on) {
    d += ` ${hopArc({ x: h.x - u.x * HOP, y: h.y - u.y * HOP }, { x: h.x + u.x * HOP, y: h.y + u.y * HOP })}`;
  }
  return `${d} L ${b.x} ${b.y}`;
}

/** An SVG path through the points, with its corners rounded and a hop wherever `hops` lies on a straight run. */
export function roundedPath(points: Point[], radius = 8, hops: Point[] = []): string {
  if (points.length === 0) return "";
  let d = `M ${points[0]!.x} ${points[0]!.y}`;
  let pen = points[0]!;
  for (let n = 1; n < points.length - 1; n++) {
    const [a, b, c] = [points[n - 1]!, points[n]!, points[n + 1]!];
    const r = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const toward = (p: Point, q: Point) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { x: p.x + ((q.x - p.x) / len) * r, y: p.y + ((q.y - p.y) / len) * r };
    };
    const p1 = toward(b, a);
    const p2 = toward(b, c);
    d += `${run(pen, p1, hops)} Q ${b.x} ${b.y} ${p2.x} ${p2.y}`;
    pen = p2;
  }
  const last = points.at(-1)!;
  return `${d}${run(pen, last, hops)}`;
}

/** The S-curve as an SVG path. With hops it is drawn through its samples, so a bump can be cut into it. */
export function curvePath(route: Point[], hops: Point[] = []): string {
  const [start, end] = [route[0]!, route[1]!];
  if (hops.length === 0) {
    const [c1, c2] = curveControls(start, end);
    return `M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
  }
  const poly = sampleCurve(start, end);
  const along = [0];
  for (let i = 1; i < poly.length; i++)
    along.push(along[i - 1]! + Math.hypot(poly[i]!.x - poly[i - 1]!.x, poly[i]!.y - poly[i - 1]!.y));
  const at = (s: number): Point => {
    let i = 1;
    while (i < poly.length - 1 && along[i]! < s) i++;
    const t = (s - along[i - 1]!) / (along[i]! - along[i - 1]! || 1);
    return { x: lerp(poly[i - 1]!.x, poly[i]!.x, t), y: lerp(poly[i - 1]!.y, poly[i]!.y, t) };
  };
  const cuts = hops
    .map((h) => {
      let best = { s: 0, dist: Infinity };
      poly.forEach((p, i) => {
        const dist = Math.hypot(p.x - h.x, p.y - h.y);
        if (dist < best.dist) best = { s: along[i]!, dist };
      });
      return best.s;
    })
    .sort((a, b) => a - b);
  let d = `M ${start.x} ${start.y}`;
  let from = 0;
  for (const s of cuts) {
    if (s - HOP <= from || s + HOP >= along.at(-1)!) continue;
    for (let i = 1; i < poly.length; i++)
      if (along[i]! > from && along[i]! < s - HOP) d += ` L ${poly[i]!.x} ${poly[i]!.y}`;
    d += ` ${hopArc(at(s - HOP), at(s + HOP))}`;
    from = s + HOP;
  }
  for (let i = 1; i < poly.length; i++) if (along[i]! > from) d += ` L ${poly[i]!.x} ${poly[i]!.y}`;
  return d;
}

/** The SVG path of a route, whatever kind it is. */
export const routePath = (route: Point[], radius: number, hops: Point[] = []) =>
  isCurve(route) ? curvePath(route, hops) : roundedPath(route, radius, hops);

/** How far apart two Transitions that would run along the same line are drawn. */
const LANE = 10;
/**
 * Moves apart the straight runs of different Transitions that lie along one another, each to its own lane. A run that
 * touches a Step (the first and last of a route) stays, so Transitions out of one Step still leave from one point.
 */
export function spreadLanes(routes: Map<string, Point[]>): Map<string, Point[]> {
  const out = new Map<string, Point[]>();
  for (const [id, r] of routes) out.set(id, isCurve(r) ? r : r.map((p) => ({ ...p })));
  type Run = { id: string; k: number; at: number; lo: number; hi: number };
  for (const axis of ["x", "y"] as const) {
    const other = axis === "x" ? "y" : "x";
    const runs: Run[] = [];
    for (const [id, r] of out) {
      if (isCurve(r)) continue;
      for (let k = 1; k + 1 < r.length - 1; k++) {
        const [a, b] = [r[k]!, r[k + 1]!];
        if (a[axis] !== b[axis]) continue;
        runs.push({ id, k, at: a[axis], lo: Math.min(a[other], b[other]), hi: Math.max(a[other], b[other]) });
      }
    }
    const byLine = new Map<number, Run[]>();
    for (const run of runs) byLine.set(run.at, [...(byLine.get(run.at) ?? []), run]);
    for (const group of byLine.values()) {
      const crowded = group.filter((r) =>
        group.some((o) => o !== r && o.id !== r.id && o.lo < r.hi - 1 && r.lo < o.hi - 1),
      );
      const ids = [...new Set(crowded.map((r) => r.id))].sort();
      for (const r of crowded) {
        const shift = (ids.indexOf(r.id) - (ids.length - 1) / 2) * LANE;
        const route = out.get(r.id)!;
        route[r.k]![axis] += shift;
        route[r.k + 1]![axis] += shift;
      }
    }
  }
  return out;
}

/** How far from either end of a Transition a crossing is left plain: its lines share the Step they leave or reach. */
const HOP_MARGIN = 28;
/** The point where two segments cross, if they do. */
function crossing(p1: Point, p2: Point, q1: Point, q2: Point): Point | null {
  if (!properCross(p1, p2, q1, q2)) return null;
  const [r, s] = [
    { x: p2.x - p1.x, y: p2.y - p1.y },
    { x: q2.x - q1.x, y: q2.y - q1.y },
  ];
  const t = ((q1.x - p1.x) * s.y - (q1.y - p1.y) * s.x) / (r.x * s.y - r.y * s.x);
  return { x: p1.x + t * r.x, y: p1.y + t * r.y };
}
/** How level a segment runs: 1 for flat, 0 for upright. */
const levelness = (a: Point, b: Point) => Math.abs(b.x - a.x) / (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) || 1);

/** Where each Transition hops over another: at every crossing, the one that runs the more level hops. */
export function findHops(routes: Map<string, Point[]>): Map<string, Point[]> {
  const lines = [...routes].map(([id, r]) => ({ id, line: polyline(r) }));
  const hops = new Map<string, Point[]>();
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const [A, B] = [lines[i]!, lines[j]!];
      for (let a = 1; a < A.line.length; a++) {
        for (let b = 1; b < B.line.length; b++) {
          const p = crossing(A.line[a - 1]!, A.line[a]!, B.line[b - 1]!, B.line[b]!);
          if (!p) continue;
          const nearEnd = [A.line[0]!, A.line.at(-1)!, B.line[0]!, B.line.at(-1)!].some(
            (e) => Math.hypot(e.x - p.x, e.y - p.y) < HOP_MARGIN,
          );
          if (nearEnd) continue;
          const [la, lb] = [levelness(A.line[a - 1]!, A.line[a]!), levelness(B.line[b - 1]!, B.line[b]!)];
          const hopper = la > lb || (la === lb && A.id > B.id) ? A.id : B.id;
          hops.set(hopper, [...(hops.get(hopper) ?? []), p]);
        }
      }
    }
  }
  return hops;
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
