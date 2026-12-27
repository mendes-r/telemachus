/** Stretches of time laid over each other. Pure. */

/** A stretch of time, in ms since the epoch. */
export interface Span {
  start: number;
  end: number;
}

/** The same stretches, in order, with those that touch or overlap made one. */
export function union(spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({ start, end });
  }
  return merged;
}

/** How long they last, what overlaps counted once. */
export const length = (spans: readonly Span[]) => union(spans).reduce((sum, { start, end }) => sum + end - start, 0);

/** What of `spans` lies outside `others`. */
export function outside(spans: readonly Span[], others: readonly Span[]): Span[] {
  const cuts = union(others);
  return union(spans).flatMap(({ start, end }) => {
    const left: Span[] = [];
    let from = start;
    for (const cut of cuts) {
      if (cut.end <= from || cut.start >= end) continue;
      if (cut.start > from) left.push({ start: from, end: cut.start });
      from = cut.end;
    }
    if (from < end) left.push({ start: from, end });
    return left;
  });
}

/** When an event says it happened, in ms since the epoch; undefined when it doesn't. */
export const ms = (at: string | undefined): number | undefined => {
  const time = at === undefined ? NaN : Date.parse(at);
  return Number.isNaN(time) ? undefined : time;
};
