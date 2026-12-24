import { resolveModel, type ModelProfile, type ResolvedModel } from "./model-profile.js";
import { usabilityText, type ProviderCatalog } from "./provider-catalog.js";
import { EngineError } from "./runs.js";

/** The model a person picked for something outside a Run, by its Model Profile. Throws EngineError if it can't be used. */
export async function askedModel(
  catalog: ProviderCatalog,
  profiles: readonly ModelProfile[],
  name: string,
): Promise<ResolvedModel> {
  const found = resolveModel(profiles, name);
  if (!found) throw new EngineError("unknown-model-profile", `No Model Profile "${name}"`);
  const problem = usabilityText(await catalog.usability(found.provider, { recheck: true }));
  if (problem) throw new EngineError("provider-unusable", problem);
  return found;
}

/** What a subscription limit said, for a person to read. */
export const limitText = ({ reason, resetsAt }: { reason: string; resetsAt?: string }) =>
  resetsAt ? `${reason} (resets ${resetsAt})` : reason;
