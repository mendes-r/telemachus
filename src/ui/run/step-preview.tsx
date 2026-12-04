import type { Step } from "../../engine/workflow-schema.js";

/** The panel with no Run and a Step selected. */
export function StepPreview({ step }: { step: Step }) {
  return (
    <section aria-label={`Step ${step.id}`}>
      <h3>{step.id}</h3>
      <p>
        {step.model.provider} / {step.model.name}
      </p>
      <pre className="output" tabIndex={0} aria-label="Instruction">
        {step.instruction}
      </pre>
    </section>
  );
}
