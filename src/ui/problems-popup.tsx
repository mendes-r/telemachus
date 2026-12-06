import { useState } from "react";

export interface PopupProblem {
  message: string;
  /** The Step the problem concerns, if any: shown in bold, and clickable when `onSelectStep` is given. */
  step?: string;
}

/**
 * The open Workflow's problems, floating at the top left of the content area, under its name, where they can't be
 * missed. A Workflow with problems is saved but can't run, so this stays up until they are fixed; it can be folded to
 * a single line.
 */
export function ProblemsPopup({
  problems,
  heading,
  onSelectStep,
}: {
  problems: PopupProblem[];
  /** What the problems mean here, for example that the Workflow can't run yet. */
  heading: string;
  onSelectStep?: (step: string) => void;
}) {
  const [folded, setFolded] = useState(false);
  if (problems.length === 0) return null;
  const count = `${problems.length} ${problems.length === 1 ? "problem" : "problems"}`;
  return (
    <aside className="problems-popup" aria-label="Workflow problems" data-folded={folded}>
      <div className="problems-popup-head">
        <strong>
          {count}: {heading}
        </strong>
        <button
          type="button"
          className="problems-popup-fold"
          aria-expanded={!folded}
          aria-label={folded ? "Show problems" : "Hide problems"}
          onClick={() => setFolded(!folded)}
        >
          {folded ? "Show" : "Hide"}
        </button>
      </div>
      {!folded && (
        <ul aria-label="Validation problems">
          {problems.map((p, i) => (
            <li key={`${i}:${p.message}`}>
              {p.step && onSelectStep ? (
                <button type="button" className="problems-popup-step" onClick={() => onSelectStep(p.step!)}>
                  {p.step}:
                </button>
              ) : p.step ? (
                <strong>{p.step}: </strong>
              ) : null}{" "}
              {p.message}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
