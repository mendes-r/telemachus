import { useState } from "react";
import { resolveModel, type ModelProfile } from "../../engine/model-profile.js";
import type { Provider } from "../../engine/workflow-schema.js";
import type { ModelChoice } from "../guide/conversation.js";
import { useProviders } from "./providers.js";
import { modelOnProviderSwitch, modelWarning, providerOptions } from "./pickers.js";

/** The value of the model select that opens free text, for a model the list doesn't have. */
const OTHER = "\u0000other";

/** The Provider and model a Step's `model` shows as: its Model Profile's, or what the draft holds until it is saved. */
export function modelChoice(profiles: readonly ModelProfile[], model: unknown): ModelChoice {
  if (typeof model !== "string") return model as ModelChoice;
  const resolved = resolveModel(profiles, model);
  return resolved ? { provider: resolved.provider, name: resolved.model } : { provider: "", name: "" };
}

/**
 * A model's Provider and name. A Provider that reports its models gets a select as the main control, with "Other…"
 * opening free text for a model the list doesn't have yet. Without a list (Azure, or the call failed) the name is
 * free text. Switching Provider never leaves another Provider's model name behind. An empty Provider, where nothing
 * has been picked yet, offers no model.
 */
export function ModelFields({
  value,
  onChange,
  label,
}: {
  value: ModelChoice;
  onChange: (v: ModelChoice & { provider: Provider }) => void;
  label: string;
}) {
  const { list, error, refresh } = useProviders();
  const [typing, setTyping] = useState<string>();
  const offer = list?.find((p) => p.id === value.provider);
  const provider = value.provider as Provider;
  const models = offer?.models ?? [];
  const warning = modelWarning(list, value.provider, value.name);
  const listed = models.some((m) => m.id === value.name);
  // Free text when there is no list, when "Other…" was chosen for this Provider, or when the name isn't in the list.
  const freeText = value.provider !== "" && (models.length === 0 || typing === value.provider || !listed);
  return (
    <>
      <div className="field-row">
        <label>
          {label} provider{" "}
          <select
            value={value.provider}
            onChange={(e) => {
              const next = e.target.value as Provider;
              setTyping(undefined);
              onChange({ provider: next, name: modelOnProviderSwitch(list, next, value.name) });
            }}
          >
            {list && value.provider === "" && (
              <option value="" disabled>
                Pick a Provider
              </option>
            )}
            {providerOptions(list, value.provider).map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" aria-label={`Refresh ${label} list`} onClick={refresh}>
          Refresh
        </button>
      </div>
      {models.length > 0 && (
        <label>
          {label}{" "}
          <select
            value={freeText ? OTHER : value.name}
            onChange={(e) => {
              if (e.target.value === OTHER) setTyping(value.provider);
              else {
                setTyping(undefined);
                onChange({ provider, name: e.target.value });
              }
            }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            <option value={OTHER}>Other…</option>
          </select>
        </label>
      )}
      {freeText && (
        <>
          {" "}
          <label>
            {label} name <input value={value.name} onChange={(e) => onChange({ provider, name: e.target.value })} />
          </label>
        </>
      )}
      {warning && (
        <span role="status" className="field-note">
          {warning}
        </span>
      )}
      {offer?.modelsProblem && (
        <span role="status" className="field-note">
          {offer.modelsProblem}
          {models.length === 0 && " Type the model's name instead."}
        </span>
      )}
      {error && (
        <span role="status" className="field-note">
          Could not load the Providers: {error}
        </span>
      )}
    </>
  );
}
