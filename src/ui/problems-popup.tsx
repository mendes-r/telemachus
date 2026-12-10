import type { ReactNode } from "react";
import { problemText } from "../engine/validation.js";
import { WarningSign } from "./warning-sign.js";

export interface PopupProblem {
  message: string;
  /** See `WorkflowProblem`. */
  detail?: string;
  /** The Step the problem concerns, if any: shown in bold, and clickable when `onSelectStep` is given. */
  step?: string;
}

/**
 * The open Workflow's problems: a red warning sign at the top right of the content area, which opens the list. A
 * Workflow with problems is saved but can't run, so the sign stays until they are fixed.
 */
export function ProblemsPopup({
  problems,
  heading,
  onSelectStep,
  defaultOpen,
  action,
}: {
  problems: PopupProblem[];
  /** What the problems mean here, for example that the Workflow can't run yet. */
  heading: string;
  onSelectStep?: (step: string) => void;
  /** Open from the start, where there is nothing else to look at. */
  defaultOpen?: boolean;
  /** Shown under the list: somewhere to go to fix them. */
  action?: ReactNode;
}) {
  if (problems.length === 0) return null;
  const label = `${problems.length} ${problems.length === 1 ? "problem" : "problems"}: ${heading}`;
  return (
    <WarningSign
      className="problems-popup"
      name="Workflow problems"
      label={label}
      count={problems.length}
      defaultOpen={defaultOpen}
    >
      <strong>{label}</strong>
      <ul aria-label="Validation problems">
        {problems.map((p, i) => (
          <li key={`${i}:${p.message}`}>
            {p.step && onSelectStep ? (
              <button type="button" className="warning-sign-step" onClick={() => onSelectStep(p.step!)}>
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
    </WarningSign>
  );
}
