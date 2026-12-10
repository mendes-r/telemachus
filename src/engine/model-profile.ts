/**
 * Model Profiles: the names a Workspace gives to one model of one Provider (ADR 0014). Everything here is pure, so
 * Builder mode and the engine resolve a name the same way. Reading and writing the file is in model-profiles-file.ts.
 */
import { PROVIDERS, type Provider } from "./workflow-schema.js";

export interface ModelProfile {
  name: string;
  provider: Provider;
  model: string;
}

/** The Provider and model a Step's Model Profile stood for, as a Run records it. */
export interface ResolvedModel {
  profile: string;
  provider: Provider;
  model: string;
}

export const PROVIDER_LABELS: Record<Provider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  "azure-openai": "Azure OpenAI",
  ollama: "Ollama",
  "claude-code": "Claude Code",
  copilot: "Copilot",
};

export const isProvider = (value: unknown): value is Provider => (PROVIDERS as readonly unknown[]).includes(value);

/** Names are compared without regard to case. */
export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const findModelProfile = <T extends ModelProfile>(profiles: readonly T[], name: string): T | undefined =>
  profiles.find((p) => sameName(p.name, name));

/** A Provider and model written on a Step itself, the form Workflow files had before Model Profiles. */
export interface InlineModel {
  provider: Provider;
  model: string;
}

/** `raw` as an inline model, or undefined if it is not one. A missing Provider meant Anthropic. */
export function inlineModel(raw: unknown): InlineModel | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { provider = "anthropic", name } = raw as { provider?: unknown; name?: unknown };
  return isProvider(provider) && typeof name === "string" ? { provider, model: name } : undefined;
}

/** The name a Model Profile made from an inline model gets, told apart by a number when it is taken. */
function generatedName({ provider, model }: InlineModel, taken: readonly ModelProfile[]): string {
  const base = `${PROVIDER_LABELS[provider]} · ${model}`;
  let name = base;
  for (let n = 2; findModelProfile(taken, name); n++) name = `${base} (${n})`;
  return name;
}

/** The first Model Profile for that Provider and model; one is made and added to `profiles` when there is none. */
export function profileFor<T extends ModelProfile>(
  profiles: T[],
  inline: InlineModel,
  make: (profile: ModelProfile) => T,
): T {
  const found = profiles.find((p) => p.provider === inline.provider && p.model === inline.model);
  if (found) return found;
  const made = make({ name: generatedName(inline, profiles), ...inline });
  profiles.push(made);
  return made;
}

/**
 * What a Step's `model` stands for: the Model Profile it names, or undefined if there is none by that name. A draft in
 * Builder mode may still hold an inline model, which is named when it is saved; its `profile` is empty until then.
 */
export function resolveModel(profiles: readonly ModelProfile[], model: unknown): ResolvedModel | undefined {
  if (typeof model === "string") {
    const found = findModelProfile(profiles, model);
    return found && { profile: found.name, provider: found.provider, model: found.model };
  }
  const inline = inlineModel(model);
  if (!inline?.model) return undefined;
  const found = profiles.find((p) => p.provider === inline.provider && p.model === inline.model);
  return { profile: found?.name ?? "", ...inline };
}
