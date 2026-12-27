/** What the canvas marks about the Parallel Paths of a Workflow (ADR 0024). Pure. */
import { parallelPathsFrom, startedTogether } from "../../engine/parallel-paths.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import { edgeId } from "./geometry.js";

export interface ParallelMarks {
  /** For each Transition that can be taken together with others, by `edgeId`: the Steps the others lead to. */
  together: Map<string, string[]>;
  /** For each Joining Step: the Steps whose Parallel Paths meet there. */
  joining: Map<string, string[]>;
}

export function parallelMarks(wf: Workflow): ParallelMarks {
  const together: ParallelMarks["together"] = new Map();
  const joining: ParallelMarks["joining"] = new Map();
  for (const step of wf.steps) {
    const sets = startedTogether(wf, step);
    if (sets.length === 0) continue;
    for (const to of new Set(sets.flat()))
      together.set(edgeId(step.id, to), [
        ...new Set(sets.filter((set) => set.includes(to)).flatMap((set) => set.filter((other) => other !== to))),
      ]);
    const meet = parallelPathsFrom(wf, step.id)?.joining;
    if (meet !== undefined) joining.set(meet, [...(joining.get(meet) ?? []), step.id]);
  }
  return { together, joining };
}
