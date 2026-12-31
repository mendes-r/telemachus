/**
 * The Parallel Paths a Step starts and the Joining Step they meet at, read off the Workflow's graph (ADR 0024).
 * Pure, and used by validation, the engine and the editor alike.
 */
import { decidingField, decidingValues, transitionsFrom } from "./output-fields.js";
import type { Step, TransitionRef, Workflow } from "./workflow-schema.js";

export interface ParallelPath {
  /** The Step its Transition from the starting Step leads to, which tells it apart from the others. */
  first: string;
  /** Every Step in it, in the Workflow's order. */
  steps: string[];
}

export interface ParallelPaths {
  /** The Step that starts them. */
  from: string;
  /** In the order of their Transitions. */
  paths: ParallelPath[];
  /** Where they meet. Absent only when they meet nowhere, which validation refuses. */
  joining?: string;
}

/**
 * The sets of two or more Steps that a Step's Transitions can start together: all of them when no field decides or one
 * of several choices does, else those of each one value. Empty for a Step that only ever takes one Transition.
 */
export function startedTogether(wf: Workflow, step: Step): string[][] {
  const out = transitionsFrom(wf, step.id);
  const field = decidingField(step);
  // A field that is named and can't decide is an error, never "all".
  if (!field && step.decidedBy !== undefined) return [];
  const sets =
    !field || field.type === "choices"
      ? [out]
      : decidingValues(field).map((v) => out.filter((t) => t.when?.includes(v)));
  return sets.map((set) => [...new Set(set.map((t) => t.to))]).filter((set) => set.length > 1);
}

/** How far each Step is from `first`, without passing `stops`: neither these nor what is only behind them is in it. */
function distances(transitions: TransitionRef[], first: string, stops: string[]): Map<string, number> {
  const found = new Map<string, number>();
  if (stops.includes(first)) return found;
  found.set(first, 0);
  // A Map goes on to what is added while it is walked, so this is breadth first.
  for (const [id, distance] of found)
    for (const t of transitions)
      if (t.from === id && !found.has(t.to) && !stops.includes(t.to)) found.set(t.to, distance + 1);
  return found;
}

/**
 * The Step where paths that begin at `firsts` meet. In a Workflow that can run it is the only Step every way out of all
 * of them leads to first. In any other it is the one most of them meet at, so that validation can say what is amiss.
 */
function joiningStep(wf: Workflow, from: string, firsts: string[]): string | undefined {
  const reach = firsts.map((first) => distances(wf.transitions, first, [from]));
  /** Whether a path can't end the Run or go back to `from` without passing `joining`. */
  const leadsOnlyTo = (first: string, joining: string) =>
    first !== from &&
    [...distances(wf.transitions, first, [from, joining]).keys()].every((id) => {
      const out = transitionsFrom(wf, id);
      return out.length > 0 && out.every((t) => t.to !== from);
    });
  let best: { id: string; rank: number[] } | undefined;
  for (const { id } of wf.steps) {
    const reaching = firsts.filter((_, i) => reach[i]!.has(id));
    if (reaching.length < 2) continue;
    const rank = [
      reaching.filter((first) => leadsOnlyTo(first, id)).length,
      reaching.length,
      -reach.reduce((sum, r) => sum + (r.get(id) ?? 0), 0),
    ];
    const at = best ? rank.findIndex((n, i) => n !== best!.rank[i]) : 0;
    if (at >= 0 && (!best || rank[at]! > best.rank[at]!)) best = { id, rank };
  }
  return best?.id;
}

/**
 * The Parallel Paths `stepId` can start, and their Joining Step; undefined when it starts none. A Transition never taken
 * together with another begins no path. Of a Workflow that doesn't pass validation this is the closest reading.
 */
export function parallelPathsFrom(wf: Workflow, stepId: string): ParallelPaths | undefined {
  const step = wf.steps.find((s) => s.id === stepId);
  const together = step ? new Set(startedTogether(wf, step).flat()) : new Set<string>();
  if (together.size === 0) return undefined;
  const firsts = [...new Set(transitionsFrom(wf, stepId).map((t) => t.to))].filter((to) => together.has(to));
  const joining = joiningStep(wf, stepId, firsts);
  const paths = firsts
    .filter((first) => first !== joining)
    .map((first) => {
      const inside = distances(wf.transitions, first, joining === undefined ? [stepId] : [stepId, joining]);
      return { first, steps: wf.steps.map((s) => s.id).filter((id) => inside.has(id)) };
    });
  return { from: stepId, paths, ...(joining === undefined ? {} : { joining }) };
}

/** The Parallel Paths of a Workflow. */
export const allParallelPaths = (wf: Workflow): ParallelPath[] =>
  wf.steps.flatMap((s) => parallelPathsFrom(wf, s.id)?.paths ?? []);

/** Whether a path works in a worktree of its own: a Step in it could change files (ADR 0025). */
export const needsWorktree = (wf: Workflow, path: ParallelPath): boolean =>
  wf.steps.some((s) => path.steps.includes(s.id) && couldChangeFiles(s));

/** Whether a Step could change files: it may write them, has the shell, or uses an MCP tool, which may do anything. */
export const couldChangeFiles = (step: Step): boolean =>
  !!step.files?.write || !!step.shell || step.mcpTools.length > 0;
