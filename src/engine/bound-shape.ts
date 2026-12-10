import type { TransitionRef } from "./workflow-schema.js";

/**
 * The groups of `ids` that Transitions between them join, in either direction. Validation and Builder mode both use it
 * to decide whether the Steps of a Context Bound hold together. Each group lists its Steps in the order of `ids`.
 */
export function connectedPieces(transitions: TransitionRef[], ids: string[]): string[][] {
  const left = new Set(ids);
  const pieces: string[][] = [];
  for (const start of ids) {
    if (!left.has(start)) continue;
    left.delete(start);
    const piece = [start];
    for (let i = 0; i < piece.length; i++) {
      for (const t of transitions) {
        const next = t.from === piece[i] ? t.to : t.to === piece[i] ? t.from : undefined;
        if (next !== undefined && left.delete(next)) piece.push(next);
      }
    }
    pieces.push(ids.filter((id) => piece.includes(id)));
  }
  return pieces;
}

/**
 * Whether a Step moving to `next` from `previous` within a Context Bound changes model, so the Provider's session
 * can't be continued and the whole context is read again. Builder mode warns on it and the engine replays on it.
 */
export const modelChanged = (
  previous: { provider: string; model: string },
  next: { provider: string; model: string },
): boolean => previous.provider !== next.provider || previous.model !== next.model;
