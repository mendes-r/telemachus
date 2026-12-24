/** What the one Model Profile dropdown offers, on a Step and in the Guide. Pure. */
import type { ModelProfileInfo } from "../engine/index.js";
import { findModelProfile, PROVIDER_LABELS, type ModelProfile } from "../engine/model-profile.js";

export interface ProfileOption {
  value: string;
  label: string;
  disabled: boolean;
}

/** "fast — Copilot · gpt-5-mini" */
export const profileLabel = ({ name, provider, model }: ModelProfile) =>
  `${name} — ${PROVIDER_LABELS[provider]} · ${model}`;

/**
 * The dropdown's choices. One that can't be used on this machine carries a warning, and with `usableOnly` can't be
 * picked. `current` is always among them, even when it is empty or nothing defines it.
 */
export function profileOptions(
  profiles: readonly ModelProfileInfo[],
  current: string,
  { usableOnly }: { usableOnly: boolean },
): ProfileOption[] {
  const options = profiles.map((p) => ({
    value: p.name,
    label: p.usable ? profileLabel(p) : `⚠ ${profileLabel(p)} (can't be used)`,
    disabled: usableOnly && !p.usable,
  }));
  if (findModelProfile(profiles, current)) return options;
  const label = current ? `⚠ ${current} (not defined)` : "Pick a Model Profile";
  return [{ value: current, label, disabled: true }, ...options];
}

/** Why the Model Profile `name` can't be used here, if it can't. */
export function profileWarning(profiles: readonly ModelProfileInfo[], name: string): string | undefined {
  const found = findModelProfile(profiles, name);
  return found && !found.usable ? found.problem : undefined;
}

/** The Model Profile asked when one was `picked` in this browser: that one while it can be used, else the first that can. */
export function pickedOrFirstUsable(profiles: readonly ModelProfileInfo[], picked: string): string {
  const found = findModelProfile(profiles, picked);
  return (found?.usable ? found : profiles.find((p) => p.usable))?.name ?? "";
}

/** The Model Profiles the Steps name that are not in the Workspace's file yet: saving the Workflow writes them. */
export function unsavedProfiles(steps: readonly { model: string }[], profiles: readonly ModelProfileInfo[]): string[] {
  const named = steps.map((s) => findModelProfile(profiles, s.model));
  return [...new Set(named.flatMap((p) => (p && !p.saved ? [p.name] : [])))];
}

/**
 * The Model Profile a new Step gets: the Workspace default. Null when the Workspace has none, so one has to be made
 * first; empty while the list is still loading.
 */
export function newStepProfile(profiles: readonly ModelProfileInfo[] | undefined): string | null {
  if (!profiles) return "";
  return profiles.length === 0 ? null : (profiles.find((p) => p.default)?.name ?? "");
}
