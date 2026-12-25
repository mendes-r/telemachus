import type { WorkflowWarning } from "../../engine/validation.js";
import { WarningSign } from "../warning-sign.js";

/** What the sign says for short: what each kind of warning in it comes to. */
const gist = (warnings: WorkflowWarning[]) =>
  [
    warnings.some((w) => w.step) && "the context is re-read",
    warnings.some((w) => w.bound) && "the Kept Context has no effect",
  ]
    .filter(Boolean)
    .join(", ");

/** A Context Bound's warnings: a yellow sign in the top right corner of its box. The Workflow still runs. */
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
  return (
    <WarningSign
      className="bound-warnings nodrag nopan"
      testId={`bound-warnings-${boundId}`}
      style={{ transform: `translate(${x}px, ${y}px) translateX(-100%)` }}
      label={`${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}: ${gist(warnings)}`}
      count={warnings.length}
    >
      <ul aria-label="Warnings">
        {warnings.map((w) => (
          <li key={`${w.step}:${w.message}`}>
            {/* A warning about the bound as a whole names it itself. */}
            {w.step && (
              <>
                {onSelectStep ? (
                  <button type="button" className="warning-sign-step" onClick={() => onSelectStep(w.step)}>
                    {w.step}:
                  </button>
                ) : (
                  <strong>{w.step}:</strong>
                )}{" "}
              </>
            )}
            {w.message}
          </li>
        ))}
      </ul>
    </WarningSign>
  );
}
