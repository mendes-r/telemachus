import type { ValueSource } from "../../engine/connections.js";
import type { ProviderInfo, ProviderValue } from "../../engine/provider-catalog.js";

const FOUND: Record<ValueSource, string> = {
  shell: "Found in the shell.",
  machine: "Found in this machine's Connections.",
  workspace: "Found in the Workspace's .env file.",
};

/** Where a value a Provider reads was found, or what it means that it wasn't. */
export function valueNote({ kind }: ProviderInfo, { secret, source }: ProviderValue): string {
  if (source) return FOUND[source];
  if (!secret) return "Not set.";
  // A subscription Provider's token only replaces the stored sign-in.
  return kind === "subscription"
    ? "Not set. Optional: your sign-in is used without it."
    : "Not found. Set it in the shell or the Workspace's .env file.";
}
