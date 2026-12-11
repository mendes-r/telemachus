import { findModelProfile } from "../engine/model-profile.js";
import { profileOptions, profileWarning } from "./model-profile-options.js";
import { openSettings } from "./settings/open-settings.js";
import { useModelProfiles } from "./use-live-data.js";

/** The value of the last option, which makes a new Model Profile instead of picking one. */
const NEW = "\u0000new";

/** The one dropdown of Model Profiles, on a Step and in the Guide, with why the chosen one can't be used. */
export function ModelProfileSelect({
  label,
  value,
  onChange,
  usableOnly = false,
}: {
  label: string;
  /** A Model Profile's name; empty when none is chosen. */
  value: string;
  onChange: (name: string) => void;
  /** Ones that can't be used on this machine can't be picked. */
  usableOnly?: boolean;
}) {
  const profiles = useModelProfiles();
  const warning = profileWarning(profiles, value);
  return (
    <>
      <label>
        {label}{" "}
        <select
          value={findModelProfile(profiles, value)?.name ?? value}
          onChange={(e) => {
            if (e.target.value === NEW) openSettings({ newProfile: true });
            else onChange(e.target.value);
          }}
        >
          {profileOptions(profiles, value, { usableOnly }).map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
          <option value={NEW}>＋ New Model Profile…</option>
        </select>
      </label>
      {warning && (
        <span role="status" className="field-note">
          ⚠ {warning}
        </span>
      )}
    </>
  );
}
