import { ApiError, errorMessage } from "./api.js";

/** Why a start or an action on a Run failed. `unusable` has one entry per Model Profile that can't be used here. */
export interface Failure {
  message: string;
  unusable?: string[];
}

export const failureOf = (e: unknown): Failure => ({
  message: errorMessage(e),
  ...(e instanceof ApiError && e.code === "model-profile-unusable" ? { unusable: e.problems } : {}),
});

export function OpenSettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}>
      Open settings
    </button>
  );
}

/** A Run refused because of its Model Profiles: each one with its reason, and the way to the settings. */
export function UnusableModelProfiles({
  problems,
  onOpenSettings,
}: {
  problems: string[];
  onOpenSettings: () => void;
}) {
  return (
    <div role="alert" className="unusable-profiles">
      <p>The Run can't go ahead: a Model Profile it uses can't be used on this machine.</p>
      <ul>
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <OpenSettingsButton onClick={onOpenSettings} />
    </div>
  );
}
