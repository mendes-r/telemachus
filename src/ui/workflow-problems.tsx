import type { ReactNode } from "react";
import { problemText } from "../engine/validation.js";
import { usePlacedNotice } from "./notice.js";

export interface WorkflowProblem {
  message: string;
  /** See `WorkflowProblem` in the engine. */
  detail?: string;
  /** The Step the problem concerns, if any: shown in bold, and clickable when `onSelectStep` is given. */
  step?: string;
}

/**
 * The open Workflow's problems, at the top of the Notice sign, with the Notices. A Workflow with problems is saved but
 * can't run, so they stay until they are fixed. Renders nothing where it is used.
 */
export function WorkflowProblems({
  problems,
  heading,
  onSelectStep,
  defaultOpen,
  action,
}: {
  problems: WorkflowProblem[];
  /** What the problems mean here, for example that the Workflow can't run yet. */
  heading: string;
  onSelectStep?: (step: string) => void;
  /** Opens the sign when they appear, where there is nothing else to look at. */
  defaultOpen?: boolean;
  /** Shown under the list: somewhere to go to fix them. */
  action?: ReactNode;
}) {
  const label = `${problems.length} ${problems.length === 1 ? "problem" : "problems"}: ${heading}`;
  usePlacedNotice(
    problems.length === 0
      ? null
      : {
          id: "workflow-problems",
          level: "problems",
          text: label,
          open: defaultOpen,
          className: "workflow-problems",
          content: (
            <>
              <strong>{label}</strong>
              <ul aria-label="Validation problems">
                {problems.map((p, i) => (
                  <li key={`${i}:${p.message}`}>
                    {p.step && onSelectStep ? (
                      <button type="button" className="problem-step" onClick={() => onSelectStep(p.step!)}>
                        {p.step}:
                      </button>
                    ) : p.step ? (
                      <strong>{p.step}: </strong>
                    ) : null}{" "}
                    {problemText(p)}
                  </li>
                ))}
              </ul>
              {action}
            </>
          ),
        },
  );
  return null;
}
