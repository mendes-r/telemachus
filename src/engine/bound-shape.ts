import type { ModelSpec } from "./providers.js";
import type { TransitionRef, Workflow } from "./workflow-schema.js";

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

/** A model context that outlasts one visit to one Step: a Context Bound's, or a Step's own Kept Context. */
export interface LastingContext {
  /** Tells it apart from the Workflow's others. */
  id: string;
  /** What to call it in a message. */
  label: string;
  /** The Steps that work in it. */
  steps: string[];
  /** Whether it goes on when a Run comes back to it from a Step outside it (ADR 0023). */
  kept: boolean;
}

/** The lasting context a Step works in, or undefined when each visit to it starts from nothing. */
export function lastingContextOf(wf: Workflow, stepId: string): LastingContext | undefined {
  const bound = wf.contextBounds?.find((b) => b.steps.includes(stepId));
  if (bound)
    return { id: bound.id, label: `Context Bound "${bound.id}"`, steps: bound.steps, kept: !!bound.keepsContext };
  if (!wf.steps.find((s) => s.id === stepId)?.keepsContext) return undefined;
  return { id: `step:${stepId}`, label: `The Kept Context of Step "${stepId}"`, steps: [stepId], kept: true };
}

/**
 * Which of `steps` a Run can come back to by Transitions once it has left them from one of `leaving`. A loop that stays
 * inside them does not count, except that of a single Step to itself. Without such a way back, their Kept Context is
 * never continued.
 */
export function comesBackTo(transitions: TransitionRef[], steps: string[], leaving = steps): string[] {
  const seen = new Set<string>();
  const todo = transitions
    .filter((t) => leaving.includes(t.from) && (steps.length === 1 || !steps.includes(t.to)))
    .map((t) => t.to);
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (!steps.includes(id)) todo.push(...transitions.filter((t) => t.from === id).map((t) => t.to));
  }
  return steps.filter((id) => seen.has(id));
}

/**
 * Whether a Step moving to `next` from `previous` within a Context Bound changes model, so the Provider's session
 * can't be continued and the whole context is read again. Builder mode warns on it and the engine replays on it.
 */
export const modelChanged = (previous: ModelSpec, next: ModelSpec): boolean =>
  previous.provider !== next.provider || previous.model !== next.model;
