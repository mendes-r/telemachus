import { api } from "../api.js";
import { live } from "../use-live-data.js";

/**
 * Whether a Workflow can run depends on its Model Profiles and this machine's Connections, so the list is fetched
 * again after either changes. If that fails, the server's next push brings it.
 */
export function reloadWorkflows(): void {
  api.workflows.list().then(
    (list) => live.workflows.update(() => list),
    () => {},
  );
}

/** Fetches the Model Profiles again, with whether each can be used. `fresh` asks the Providers anew. */
export function reloadModelProfiles(options: { fresh?: boolean } = {}): void {
  api.modelProfiles.list(options).then(
    (next) => live.modelProfiles.update(() => next),
    () => {},
  );
}
