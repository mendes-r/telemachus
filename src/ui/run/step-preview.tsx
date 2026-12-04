import type { Step } from "../../engine/workflow-schema.js";
import { useInventory } from "../use-live-data.js";
import { inventorySkills } from "./skill-details.js";
import { StepAnatomy } from "./step-anatomy.js";

/** The panel with no Run and a Step selected. */
export function StepPreview({ step }: { step: Step }) {
  const inventory = useInventory();
  return (
    <section aria-label={`Step ${step.id}`}>
      <h3>{step.id}</h3>
      <StepAnatomy step={step} skills={inventory && inventorySkills(inventory)} />
    </section>
  );
}
