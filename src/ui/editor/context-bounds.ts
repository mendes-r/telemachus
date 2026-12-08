import { connectedPieces } from "../../engine/bound-shape.js";
import type { ContextBound, TransitionRef, Workflow } from "../../engine/workflow-schema.js";

/**
 * Pure edits behind Context Bounds in Builder mode. A bound is saved as `contextBounds`: a list of `{ id, name?, steps }`.
 * Edits that can disconnect a bound return the Workflow with the bounds repaired, and say what they changed.
 */

/** A Workflow after an edit, and what the edit changed besides what the Designer asked for. */
export interface Edited {
  workflow: Workflow;
  notes: string[];
}

const withBounds = (wf: Workflow, bounds: ContextBound[]): Workflow => {
  const { contextBounds: _drop, ...rest } = wf;
  return bounds.length ? { ...rest, contextBounds: bounds } : rest;
};

const label = (b: ContextBound) => `Context Bound "${b.name || b.id}"`;

export const boundOf = (wf: Workflow, stepId: string): ContextBound | undefined =>
  wf.contextBounds?.find((b) => b.steps.includes(stepId));

/** Why `ids` can't share a context, or null when they can. */
export function shareContextProblem(wf: Workflow, ids: string[]): string | null {
  const steps = [...new Set(ids)].filter((id) => wf.steps.some((s) => s.id === id));
  if (steps.length < 2) return "Select two or more Steps to share a context.";
  const taken = steps.find((id) => boundOf(wf, id));
  if (taken) return `Step "${taken}" is already in ${label(boundOf(wf, taken)!)}. A Step can be in only one.`;
  if (connectedPieces(wf.transitions, steps).length > 1)
    return "The selected Steps must be joined by Transitions between them.";
  return null;
}

/** Makes a bound of `ids`, in the order the Steps are listed. */
export function shareContext(wf: Workflow, ids: string[]): Workflow {
  if (shareContextProblem(wf, ids)) return wf;
  const bounds = wf.contextBounds ?? [];
  let n = bounds.length + 1;
  while (bounds.some((b) => b.id === `bound-${n}`)) n++;
  const steps = wf.steps.map((s) => s.id).filter((id) => ids.includes(id));
  return withBounds(wf, [...bounds, { id: `bound-${n}`, steps }]);
}

/** The bounds a Step in none can be added to: those a Transition joins it to. */
export function joinableBounds(wf: Workflow, stepId: string): ContextBound[] {
  if (boundOf(wf, stepId)) return [];
  return (wf.contextBounds ?? []).filter((b) =>
    wf.transitions.some(
      (t) => (t.from === stepId && b.steps.includes(t.to)) || (t.to === stepId && b.steps.includes(t.from)),
    ),
  );
}

/** The Steps that can be added to a bound. */
export const joinableSteps = (wf: Workflow, boundId: string): string[] =>
  wf.steps.map((s) => s.id).filter((id) => joinableBounds(wf, id).some((b) => b.id === boundId));

export function addStepToBound(wf: Workflow, boundId: string, stepId: string): Workflow {
  if (!joinableBounds(wf, stepId).some((b) => b.id === boundId)) return wf;
  return withBounds(
    wf,
    (wf.contextBounds ?? []).map((b) =>
      b.id === boundId
        ? { ...b, steps: wf.steps.map((s) => s.id).filter((id) => id === stepId || b.steps.includes(id)) }
        : b,
    ),
  );
}

/** An empty name takes the name off. */
export function renameBound(wf: Workflow, boundId: string, name: string): Workflow {
  return withBounds(
    wf,
    (wf.contextBounds ?? []).map((b) => {
      if (b.id !== boundId) return b;
      const { name: _drop, ...rest } = b;
      return name ? { ...rest, name } : rest;
    }),
  );
}

/** Takes the bound away. Its Steps and Transitions stay as they are. */
export function deleteBound(wf: Workflow, boundId: string): Workflow {
  return withBounds(
    wf,
    (wf.contextBounds ?? []).filter((b) => b.id !== boundId),
  );
}

/**
 * Splits each bound into the connected pieces its Steps now form, and drops any piece of fewer than two Steps. The
 * first piece keeps the bound's id and name; the others get new ids.
 */
export function repairBounds(wf: Workflow): Edited {
  if (!wf.contextBounds) return { workflow: wf, notes: [] };
  const exists = new Set(wf.steps.map((s) => s.id));
  const taken = new Set(wf.contextBounds.map((b) => b.id));
  const notes: string[] = [];
  const bounds = wf.contextBounds.flatMap((b) => {
    const pieces = connectedPieces(
      wf.transitions,
      b.steps.filter((id) => exists.has(id)),
    );
    const kept = pieces.filter((p) => p.length >= 2);
    if (kept.length === 0) {
      notes.push(`${label(b)} was removed: fewer than two of its Steps are still joined.`);
      return [];
    }
    if (kept.length > 1)
      notes.push(`${label(b)} was split into ${kept.length} bounds, one for each group of joined Steps.`);
    else if (pieces.length > 1) notes.push(`${label(b)} lost the Steps that were no longer joined to the rest.`);
    return kept.map((steps, i): ContextBound => {
      if (i === 0) return { ...b, steps };
      let n = 2;
      while (taken.has(`${b.id}-${n}`)) n++;
      taken.add(`${b.id}-${n}`);
      return { ...b, id: `${b.id}-${n}`, steps };
    });
  });
  return { workflow: withBounds(wf, bounds), notes };
}

/** Deletes Steps and their Transitions, then repairs the bounds they were in. */
export function deleteSteps(wf: Workflow, ids: string[]): Edited {
  return repairBounds({
    ...wf,
    steps: wf.steps.filter((s) => !ids.includes(s.id)),
    transitions: wf.transitions.filter((t) => !ids.includes(t.from) && !ids.includes(t.to)),
  });
}

/** Deletes Transitions, then repairs the bounds they were joining. */
export function deleteTransitions(wf: Workflow, edges: TransitionRef[]): Edited {
  return repairBounds({
    ...wf,
    transitions: wf.transitions.filter((t) => !edges.some((e) => e.from === t.from && e.to === t.to)),
  });
}

/** Takes a Step out of its bound. A bound left with one Step is removed; one it no longer holds together is split. */
export function removeStepFromBound(wf: Workflow, stepId: string): Edited {
  return repairBounds(
    withBounds(
      wf,
      (wf.contextBounds ?? []).map((b) => ({ ...b, steps: b.steps.filter((id) => id !== stepId) })),
    ),
  );
}

/** Whether the Transition enters a bound from a Step outside it, so the Step it enters starts a fresh context. */
export function startsFreshContext(wf: Workflow, t: TransitionRef): boolean {
  const into = boundOf(wf, t.to);
  return !!into && !into.steps.includes(t.from);
}
