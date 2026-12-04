import type { RunEvent } from "../../engine/index.js";
import type { Workflow } from "../../engine/workflow-schema.js";

export interface GuardDecision {
  decision: "approved" | "rejected";
  comment?: string;
  /** Set when the record doesn't say which Transition the decision was on: the others it may have been. */
  orTo?: string[];
}

export interface SchemaFailure {
  attempt: number;
  maxAttempts: number;
  errors: string[];
}

export interface TransitionHistory {
  decisions: GuardDecision[];
  schemaFailures: SchemaFailure[];
  /** Other Transitions with the same schema check: the Step's Output is checked once for all of them. */
  sharedWith: string[];
}

/** How the engine words a bad `next`. It is recorded with the schema errors, but no Guard made it. */
const NEXT_ERROR = '"next" must be one of ';

/** What a Run's events say happened at the Guard on one Transition, without attributing more than they record. */
export function transitionHistory(events: RunEvent[], workflow: Workflow, from: string, to: string): TransitionHistory {
  const type = workflow.transitions.find((t) => t.from === from && t.to === to)?.guard?.type;
  const others = workflow.transitions
    .filter((t) => t.from === from && t.to !== to && t.guard?.type === type)
    .map((t) => t.to);
  const decisions: GuardDecision[] = [];
  const schemaFailures: SchemaFailure[] = [];
  for (const e of events) {
    if (type === "operator-approval" && e.type === "approval-decided" && e.step === from) {
      if (e.to !== undefined && e.to !== to) continue;
      decisions.push({
        decision: e.decision,
        ...(e.comment ? { comment: e.comment } : {}),
        ...(e.to === undefined && others.length ? { orTo: others } : {}),
      });
    }
    if (type === "output-schema" && e.type === "attempt-failed" && e.step === from) {
      const errors = e.errors.filter((error) => !error.startsWith(NEXT_ERROR));
      if (errors.length) schemaFailures.push({ attempt: e.attempt, maxAttempts: e.maxAttempts, errors });
    }
  }
  return { decisions, schemaFailures, sharedWith: type === "output-schema" ? others : [] };
}
