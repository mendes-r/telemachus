import type { Step } from "../../engine/workflow-schema.js";
import { StepAnatomy } from "./step-anatomy.js";

/** The panel with no Run and a Step selected. */
export function StepPreview({ step }: { step: Step }) {
  return (
    <section aria-label={`Step ${step.id}`}>
      <h3>{step.id}</h3>
      <StepAnatomy step={step} />
    </section>
  );
}
