import { useState } from "react";
import { problemText } from "../engine/validation.js";

export interface PopupProblem {
  message: string;
  /** See `WorkflowProblem`. */
  detail?: string;
  /** The Step the problem concerns, if any: shown in bold, and clickable when `onSelectStep` is given. */
  step?: string;
}

/**
 * The open Workflow's problems, floating at the top right of the content area, where they can't be
 * missed. A Workflow with problems is saved but can't run, so this stays up until they are fixed; it can be folded to
 * a single line.
 */
export function ProblemsPopup({
  problems,
  heading,
  onSelectStep,
  kind = "problem",
}: {
  problems: PopupProblem[];
  /** What the problems mean here, for example that the Workflow can't run yet. */
  heading: string;
  onSelectStep?: (step: string) => void;
  /** A warning is drawn in yellow: the Workflow still runs. */
  kind?: "problem" | "warning";
}) {
  const [folded, setFolded] = useState(false);
  if (problems.length === 0) return null;
  const count = `${problems.length} ${problems.length === 1 ? kind : `${kind}s`}`;
  return (
    <aside
      className={`problems-popup${kind === "warning" ? " warnings" : ""}`}
      aria-label={kind === "warning" ? "Context Bound warnings" : "Workflow problems"}
      data-folded={folded}
    >
      <div className="problems-popup-head">
        <strong>
          {count}: {heading}
        </strong>
        <button
          type="button"
          className="problems-popup-fold"
          aria-expanded={!folded}
          aria-label={folded ? `Show ${kind}s` : `Hide ${kind}s`}
          onClick={() => setFolded(!folded)}
        >
          {folded ? "Show" : "Hide"}
        </button>
      </div>
      {!folded && (
        <ul aria-label={kind === "warning" ? "Warnings" : "Validation problems"}>
          {problems.map((p, i) => (
            <li key={`${i}:${p.message}`}>
              {p.step && onSelectStep ? (
                <button type="button" className="problems-popup-step" onClick={() => onSelectStep(p.step!)}>
                  {p.step}:
                </button>
              ) : p.step ? (
                <strong>{p.step}: </strong>
              ) : null}{" "}
              {problemText(p)}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
