import type { Step } from "../../engine/workflow-schema.js";
import { attachedSkills, LOADING_LABELS, toolChips } from "../editor/step-box.js";

/** What a Step is made of, read-only: its model and instruction, then its Skills and Tools. */
export function StepAnatomy({ step }: { step: Step }) {
  const skills = attachedSkills(step);
  const tools = toolChips(step);
  return (
    <>
      <h3>Model</h3>
      <p>
        {step.model.provider} / {step.model.name}
      </p>
      <h3>Instruction</h3>
      <pre className="output" tabIndex={0} aria-label="Instruction">
        {step.instruction}
      </pre>
      <section aria-label="Skills" className="step-part">
        <h3>Skills</h3>
        {skills.length === 0 && <p>None</p>}
        <ul className="rows">
          {skills.map(({ name, loading }) => (
            <li key={name}>
              {name} <small>{LOADING_LABELS[loading]}</small>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Tools" className="step-part">
        <h3>Tools</h3>
        {tools.length === 0 && <p>None</p>}
        <ul className="rows">
          {tools.map(({ label }) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
