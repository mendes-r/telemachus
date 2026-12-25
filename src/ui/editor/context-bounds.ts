import { connectedPieces } from "../../engine/bound-shape.js";
import type { ModelProfile } from "../../engine/model-profile.js";
import { boundProblems } from "../../engine/validation.js";
import { setKeepsContext } from "./form-state.js";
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

/** The Workflow with a new bound of `ids`, in the order the Steps are listed, and that bound. */
function withNewBound(wf: Workflow, ids: string[]): { workflow: Workflow; bound: ContextBound } {
  const bounds = wf.contextBounds ?? [];
  let n = bounds.length + 1;
  while (bounds.some((b) => b.id === `bound-${n}`)) n++;
  const bound = { id: `bound-${n}`, steps: wf.steps.map((s) => s.id).filter((id) => ids.includes(id)) };
  return { workflow: withBounds(wf, [...bounds, bound]), bound };
}

/** Why `ids` can't share a context, or null when they can: validation's own rules for the bound it would make. */
export function shareContextProblem(wf: Workflow, ids: string[], profiles: readonly ModelProfile[]): string | null {
  const steps = [...new Set(ids)].filter((id) => wf.steps.some((s) => s.id === id));
  if (steps.length < 2) return "Select two or more Steps to share a context.";
  const { workflow, bound } = withNewBound(wf, steps);
  return boundProblems(workflow, bound, profiles)[0] ?? null;
}

/** Makes a bound of `ids`, in the order the Steps are listed. */
export function shareContext(wf: Workflow, ids: string[], profiles: readonly ModelProfile[]): Edited {
  if (shareContextProblem(wf, ids, profiles)) return { workflow: wf, notes: [] };
  const { workflow, bound } = withNewBound(wf, ids);
  return withoutOwnContext(workflow, bound.steps, bound);
}

/** The bounds a Step in none can be added to: those a Transition joins it to, and that validation would allow it in. */
export function joinableBounds(wf: Workflow, stepId: string, profiles: readonly ModelProfile[]): ContextBound[] {
  if (boundOf(wf, stepId)) return [];
  return (wf.contextBounds ?? []).filter((b) => {
    const joined = { ...b, steps: [...b.steps, stepId] };
    const workflow = withBounds(
      wf,
      (wf.contextBounds ?? []).map((x) => (x.id === b.id ? joined : x)),
    );
    return boundProblems(workflow, joined, profiles).length === 0;
  });
}

/** The Steps that can be added to a bound. */
export const joinableSteps = (wf: Workflow, boundId: string, profiles: readonly ModelProfile[]): string[] =>
  wf.steps.map((s) => s.id).filter((id) => joinableBounds(wf, id, profiles).some((b) => b.id === boundId));

export function addStepToBound(
  wf: Workflow,
  boundId: string,
  stepId: string,
  profiles: readonly ModelProfile[],
): Edited {
  const into = joinableBounds(wf, stepId, profiles).find((b) => b.id === boundId);
  if (!into) return { workflow: wf, notes: [] };
  const joined = { ...into, steps: wf.steps.map((s) => s.id).filter((id) => id === stepId || into.steps.includes(id)) };
  const workflow = withBounds(
    wf,
    (wf.contextBounds ?? []).map((b) => (b.id === boundId ? joined : b)),
  );
  return withoutOwnContext(workflow, [stepId], joined);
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

/** Gives a bound a Kept Context, or takes it away. Off is stored as no `keepsContext` field. */
export function setBoundKeepsContext(wf: Workflow, boundId: string, on: boolean): Workflow {
  return withBounds(
    wf,
    (wf.contextBounds ?? []).map((b) => {
      if (b.id !== boundId) return b;
      const { keepsContext: _drop, ...rest } = b;
      return on ? { ...rest, keepsContext: true } : rest;
    }),
  );
}

/** The words of a message about the Steps `ids`, for one of them or for several. */
const wordsFor = (ids: string[]) => {
  const names = ids.map((id) => `"${id}"`).join(", ");
  return ids.length > 1
    ? { noLongerHave: `Steps ${names} no longer have`, their: "their", they: "they", are: "they are", share: "share" }
    : { noLongerHave: `Step ${names} no longer has`, their: "its", they: "it", are: "it is", share: "shares" };
};

/** Steps that join a bound lose a Kept Context of their own: the bound decides what they remember. */
function withoutOwnContext(wf: Workflow, ids: string[], bound: ContextBound): Edited {
  const had = wf.steps.filter((s) => s.keepsContext && ids.includes(s.id)).map((s) => s.id);
  if (had.length === 0) return { workflow: wf, notes: [] };
  const { noLongerHave, their, they, are, share } = wordsFor(had);
  return {
    workflow: had.reduce((w, id) => setKeepsContext(w, id, false), wf),
    notes: [
      bound.keepsContext
        ? `${noLongerHave} a Kept Context of ${their} own: ${they} now ${share} that of ${label(bound)}.`
        : `${noLongerHave} a Kept Context: ${label(bound)}, which ${are} now in, has none.`,
    ],
  };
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
 * first piece keeps the bound's id and name; the others get new ids. Says which Steps lost the Kept Context of the
 * bound they were in `before`.
 */
export function repairBounds(wf: Workflow, before = wf): Edited {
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
  const workflow = withBounds(wf, bounds);
  const lost = wf.steps.map((s) => s.id).filter((id) => boundOf(before, id)?.keepsContext && !boundOf(workflow, id));
  if (lost.length) {
    const { noLongerHave, are } = wordsFor(lost);
    notes.push(`${noLongerHave} a Kept Context: ${are} in no Context Bound now.`);
  }
  return { workflow, notes };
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
  const without = (wf.contextBounds ?? []).map((b) => ({ ...b, steps: b.steps.filter((id) => id !== stepId) }));
  return repairBounds(withBounds(wf, without), wf);
}

/** Whether the Transition enters a bound from a Step outside it, so the Step it enters starts a fresh context. Not said of a bound with a Kept Context. */
export function startsFreshContext(wf: Workflow, t: TransitionRef): boolean {
  const into = boundOf(wf, t.to);
  return !!into && !into.keepsContext && !into.steps.includes(t.from);
}
