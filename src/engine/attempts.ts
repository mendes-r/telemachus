import type { RunEvent } from "./runs.js";

/** An Output a Guard or the Operator rejected, and why. Visit and Attempt count from 1. */
export type RejectedOutput = { step: string; visit: number; attempt: number; output: string } & (
  { errors: string[]; comment?: never } | { comment: string; errors?: never }
);

interface Position {
  visit: number;
  attempt: number;
  /** The Output the Visit produced, until it is rejected. */
  output?: string;
}

/** The rejected Outputs of a Run, in order, read from its events. */
export function rejectedOutputs(events: RunEvent[]): RejectedOutput[] {
  const rejected: RejectedOutput[] = [];
  const positions = new Map<string, Position>();
  const nextVisit = (step: string) => {
    const position: Position = { visit: (positions.get(step)?.visit ?? 0) + 1, attempt: 1 };
    positions.set(step, position);
    return position;
  };
  // Older Runs could loop back to a Step without `step-started`: a Step producing again, unrejected, is a new Visit.
  const producing = (step: string) => {
    const position = positions.get(step);
    return position && position.output === undefined ? position : nextVisit(step);
  };
  for (const e of events) {
    if (e.type === "step-started") nextVisit(e.step);
    else if (e.type === "step-output") producing(e.step).output = e.output;
    else if (e.type === "attempt-failed") {
      const position = producing(e.step);
      const { visit, attempt } = position;
      rejected.push({ step: e.step, visit, attempt, output: e.output, errors: e.errors });
      position.attempt++;
    } else if (e.type === "approval-decided" && e.decision === "rejected") {
      const position = positions.get(e.step);
      if (position?.output === undefined) continue;
      const { visit, attempt, output } = position;
      rejected.push({ step: e.step, visit, attempt, output, comment: e.comment ?? "" });
      position.attempt++;
      delete position.output;
    }
  }
  return rejected;
}
