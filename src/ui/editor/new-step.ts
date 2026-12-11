import type { Workflow } from "../../engine/workflow-schema.js";
import { newStepProfile } from "../model-profile-options.js";
import { openSettings } from "../settings/open-settings.js";
import { live } from "../use-live-data.js";
import { addStep } from "./form-state.js";

/**
 * The Workflow with a new Step, naming the default Model Profile. With no Model Profiles there is nothing for it to
 * name, so the settings view opens to make one, and null comes back.
 */
export function addStepWithDefault(wf: Workflow): Workflow | null {
  const model = newStepProfile(live.modelProfiles.get()?.profiles);
  if (model !== null) return addStep(wf, model);
  openSettings({ newProfile: true });
  return null;
}
