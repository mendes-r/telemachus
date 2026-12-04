import type { RunEvent } from "./runs.js";

/** An Output a Guard or the Operator rejected, and why. Visit and Attempt count from 1. */
export type RejectedOutput = { step: string; visit: number; attempt: number; output: string } & (
  { errors: string[]; comment?: never } | { comment: string; errors?: never }
);

/** One Visit of a Step, with the events that belong to it. Visits count from 1 for each Step. */
export interface StepVisit {
  step: string;
  visit: number;
  /** False for a Visit older Runs made without `step-started`: its figures include the earlier Visit's. */
  announced: boolean;
  events: RunEvent[];
}

/** What a Step only does while it is working on an Output. */
const WORK = new Set<RunEvent["type"]>([
  "skill-loaded",
  "skill-refused",
  "activity",
  "tool-call",
  "attempt-failed",
  "step-measured",
  "step-output",
]);

/** How the engine words a bad `next`. It is recorded with the schema errors, but no Guard made it. */
export const NEXT_ERROR = '"next" must be one of ';

export const isRejection = (e: RunEvent): e is Extract<RunEvent, { type: "approval-decided" }> =>
  e.type === "approval-decided" && e.decision === "rejected";

/** The Visits of a Run, in the order they began, read from its events. */
export function stepVisits(events: RunEvent[]): StepVisit[] {
  const visits: StepVisit[] = [];
  const current = new Map<string, { visit: StepVisit; hasOutput: boolean }>();
  for (const e of events) {
    if (!("step" in e)) continue;
    let at = current.get(e.step);
    // Older Runs could loop back to a Step without `step-started`: a Step working again after an Output that wasn't
    // rejected is on a new Visit.
    if (!at || e.type === "step-started" || (at.hasOutput && WORK.has(e.type))) {
      const visit: StepVisit = {
        step: e.step,
        visit: (at?.visit.visit ?? 0) + 1,
        announced: e.type === "step-started",
        events: [],
      };
      at = { visit, hasOutput: false };
      current.set(e.step, at);
      visits.push(visit);
    }
    at.visit.events.push(e);
    if (e.type === "step-output") at.hasOutput = true;
    else if (isRejection(e)) at.hasOutput = false;
  }
  return visits;
}

/** The rejected Outputs of a Run, in order, read from its events. */
export function rejectedOutputs(events: RunEvent[]): RejectedOutput[] {
  return stepVisits(events).flatMap(({ step, visit, events }) => {
    const rejected: RejectedOutput[] = [];
    /** The Output the Visit produced, until it is rejected. */
    let output: string | undefined;
    for (const e of events) {
      const attempt = rejected.length + 1;
      if (e.type === "step-output") output = e.output;
      else if (e.type === "attempt-failed") rejected.push({ step, visit, attempt, output: e.output, errors: e.errors });
      else if (isRejection(e) && output !== undefined) {
        rejected.push({ step, visit, attempt, output, comment: e.comment ?? "" });
        output = undefined;
      }
    }
    return rejected;
  });
}
