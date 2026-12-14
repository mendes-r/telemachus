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

export const samePair = (a: InlineModel, b: InlineModel) => a.provider === b.provider && a.model === b.model;

/**
 * The first Model Profile an inline model stands for: one with its Provider and model, or one made from it and since
 * pointed elsewhere without being saved yet (`from`).
 */
const profileOfInline = <T extends ModelProfile & { from?: InlineModel }>(
  profiles: readonly T[],
  inline: InlineModel,
): T | undefined => profiles.find((p) => samePair(p, inline) || (p.from && samePair(p.from, inline)));

/** The Model Profile for that inline model; one is made and added to `profiles` when there is none. */
export function profileFor<T extends ModelProfile>(
  profiles: T[],
  inline: InlineModel,
  make: (profile: ModelProfile) => T,
): T {
  const found = profileOfInline(profiles, inline);
  if (found) return found;
  const made = make({ name: generatedName(inline, profiles), ...inline });
  profiles.push(made);
  return made;
}

/**
 * A Model Profile made from inline models goes away when another comes to have its Provider and model, which its Steps
 * then use. Each such change from `before` to `after` as [old name, new name], for drafts that still hold the old one.
 */
export function replacedProfiles(
  before: readonly (ModelProfile & { saved: boolean })[],
  after: readonly ModelProfile[],
): [string, string][] {
  return before.flatMap((gone): [string, string][] => {
    if (gone.saved || findModelProfile(after, gone.name)) return [];
    const successor = after.find((p) => samePair(p, gone));
    return successor ? [[gone.name, successor.name]] : [];
  });
}

/** A Model Profile's Provider and model, as a Run or Benchmark Run records them. */
export const resolvedProfile = ({ name, provider, model }: ModelProfile): ResolvedModel => ({
  profile: name,
  provider,
  model,
});

/** The Model Profile a Step's `model` stands for, whether it is a name or an inline model. */
export function profileNamedBy<T extends ModelProfile>(profiles: readonly T[], model: unknown): T | undefined {
  if (typeof model === "string") return findModelProfile(profiles, model);
  const inline = inlineModel(model);
  return inline && profileOfInline(profiles, inline);
}

/**
 * What a Step's `model` stands for: the Model Profile it names, or undefined if there is none by that name. A draft in
 * Builder mode may still hold an inline model, which is named when it is saved; its `profile` is empty until then.
 */
export function resolveModel(profiles: readonly ModelProfile[], model: unknown): ResolvedModel | undefined {
  const found = profileNamedBy(profiles, model);
  if (found) return resolvedProfile(found);
  const inline = inlineModel(model);
  return inline?.model ? { profile: "", ...inline } : undefined;
}
