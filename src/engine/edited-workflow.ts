/**
 * Whether a Run that waits on the Operator can go on with its Workflow as it is now: it may have been edited meanwhile.
 * The Run goes on from the places the graph had when it paused. Where one is gone the graph would just end, and the Run
 * would succeed with Steps left out.
 */
import { parallelPathsFrom, type ParallelPaths } from "./parallel-paths.js";
import type { RunPause } from "./run-state.js";
import { joined } from "./text.js";
import type { Workflow } from "./workflow-schema.js";

/** Parallel Paths that have started and not joined: the first Steps of those that did, and the Steps around them. */
export interface PathsUnderWay {
  from: string;
  firsts: string[];
  joining: string;
}

const quoted = (steps: readonly string[]) => joined(steps.map((s) => `"${s}"`));

/** Why a Run can't go on with this Workflow; empty when it can. */
export function whyNotResumable(
  workflow: Workflow,
  pauses: readonly RunPause[],
  underWay: PathsUnderWay | null | undefined,
): string[] {
  const problems: string[] = [];
  let now: ParallelPaths | undefined;
  if (underWay) {
    const { from, firsts, joining } = underWay;
    now = parallelPathsFrom(workflow, from);
    if (now?.joining !== joining || !firsts.every((first) => now!.paths.some((p) => p.first === first)))
      return [
        `The Run is in the Parallel Paths that Step "${from}" started at ${quoted(firsts)} and that meet at "${joining}", and the Workflow no longer has them so`,
      ];
  }
  for (const pause of pauses) {
    const { step } = pause;
    const inPath = now?.paths.some((p) => underWay!.firsts.includes(p.first) && p.steps.includes(step));
    if (!workflow.steps.some((s) => s.id === step) || (now && !inPath)) {
      problems.push(`The Run waits at Step "${step}", which is no longer ${now ? "in its Parallel Path" : "there"}`);
      continue;
    }
    if (pause.kind !== "approval" || !pause.to) continue;
    const { to } = pause;
    const out = workflow.transitions.filter((t) => t.from === step && to.includes(t.to));
    const starts = parallelPathsFrom(workflow, step)?.paths.map((p) => p.first) ?? [];
    if (
      new Set(out.map((t) => t.to)).size !== new Set(to).size ||
      !out.some((t) => t.guard?.type === "operator-approval") ||
      (to.length > 1 && !to.every((first) => starts.includes(first)))
    )
      problems.push(
        `The Run waits for approval to go from Step "${step}" to ${quoted(to)}, and the Workflow no longer asks for it there`,
      );
  }
  return problems;
}
