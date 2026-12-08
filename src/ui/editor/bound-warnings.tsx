import { useState } from "react";
import type { WorkflowWarning } from "../../engine/validation.js";

/**
 * A Context Bound's warnings: a warning sign in the top right corner of its box, which opens what they say. The Workflow
 * still runs, so they take no room until asked for.
 */
export function BoundWarnings({
  boundId,
  x,
  y,
  warnings,
  onSelectStep,
}: {
  boundId: string;
  /** The box's top right corner, in canvas units. */
  x: number;
  y: number;
  warnings: WorkflowWarning[];
  onSelectStep?: (step: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const label = `${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}: the context is re-read`;
  return (
    <div
      className="bound-warnings nodrag nopan"
      data-testid={`bound-warnings-${boundId}`}
      style={{ transform: `translate(${x}px, ${y}px) translateX(-100%)` }}
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
    >
      <button
        type="button"
        className="bound-warnings-sign"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M12 4l9 16H3zM12 10v4M12 17v.5" />
        </svg>
        {warnings.length > 1 && <span aria-hidden="true">{warnings.length}</span>}
      </button>
      {open && (
        <ul aria-label="Warnings">
          {warnings.map((w) => (
            <li key={`${w.step}:${w.message}`}>
              {onSelectStep ? (
                <button type="button" onClick={() => onSelectStep(w.step)}>
                  {w.step}:
                </button>
              ) : (
                <strong>{w.step}:</strong>
              )}{" "}
              {w.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
