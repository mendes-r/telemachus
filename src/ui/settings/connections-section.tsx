import { useEffect, useState } from "react";
import type { ConnectionProvider, Connections, ProviderInfo } from "../../engine/index.js";
import { PROVIDER_LABELS } from "../../engine/model-profile.js";
import { api, errorMessage } from "../api.js";
import { useProviders } from "../editor/providers.js";
import { reloadWorkflows } from "./reload.js";
import { valueNote } from "./value-note.js";
import { Notice } from "../notice.js";

/** One Provider: whether it can be used, where its keys were found, and the values this machine keeps for it. */
function ProviderConnection({
  provider,
  saved,
  onSaved,
}: {
  provider: ProviderInfo;
  /** This machine's Connections; undefined until they have loaded. */
  saved: Connections | undefined;
  onSaved: (connections: Connections) => void;
}) {
  const name = PROVIDER_LABELS[provider.id];
  const held = saved?.[provider.id as ConnectionProvider];
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  const secrets = provider.values.filter((v) => v.secret);
  const settable = provider.values.filter((v) => !v.secret);
  const save = async () => {
    setResult(undefined);
    try {
      onSaved(await api.connections.save(provider.id as ConnectionProvider, edits));
      setEdits({});
      setResult({ ok: true, message: "Connection saved." });
    } catch (e) {
      setResult({ ok: false, message: errorMessage(e) });
    }
  };
  return (
    <li aria-label={name}>
      <details className="settings-item">
        <summary>
          <strong>{name}</strong>
          <small className="tag">{provider.kind === "api" ? "API" : "Subscription"}</small>
          <span className="settings-state" data-usable={provider.usable}>
            {provider.usable ? "Ready" : "⚠ Not ready"}
          </span>
        </summary>
        {!provider.usable && (
          <p className="settings-state" data-usable={false}>
            {provider.problem}
          </p>
        )}
        {provider.modelsProblem && <p className="field-note">{provider.modelsProblem}</p>}
        {secrets.map((v) => (
          <p key={v.name} className="field-note">
            <code>{v.name}</code>: {valueNote(provider, v)}
          </p>
        ))}
        {settable.length > 0 && (
          <form
            aria-label={`${name} Connection`}
            className="settings-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {settable.map((v) => (
              <div key={v.name}>
                <label>
                  <code>{v.name}</code>{" "}
                  <input
                    value={edits[v.name] ?? held?.[v.name] ?? ""}
                    disabled={!held}
                    spellCheck={false}
                    onChange={(e) => setEdits({ ...edits, [v.name]: e.target.value })}
                  />
                </label>
                <p className="field-note">
                  {valueNote(provider, v)}
                  {v.source === "shell" && " It wins over what is saved here."}
                </p>
              </div>
            ))}
            <div className="settings-actions">
              <button type="submit" disabled={Object.keys(edits).length === 0}>
                Save {name} Connection
              </button>
            </div>
          </form>
        )}
        {result && (
          <p role={result.ok ? "status" : "alert"} className="field-note">
            {result.message}
          </p>
        )}
      </details>
    </li>
  );
}

/** How this machine reaches each Provider. */
export function ConnectionsSection() {
  const { list, error, refresh } = useProviders();
  const [saved, setSaved] = useState<Connections>();
  const [loadError, setLoadError] = useState<string>();
  useEffect(() => {
    api.connections.get().then(setSaved, (e: unknown) => setLoadError(errorMessage(e)));
  }, []);
  const onSaved = (connections: Connections) => {
    setSaved(connections);
    // What each Provider reports, and so what can run, may have changed.
    refresh();
    reloadWorkflows();
  };
  return (
    <section aria-label="Connections">
      <details className="settings-group" open>
        <summary>
          <h3>Connections (this machine only)</h3>
        </summary>
        <p className="field-note">
          How this machine reaches each Provider, for every Workspace, kept in <code>~/.telemachus/settings.json</code>.
          Keys and tokens are never stored there: set them in the shell or the Workspace's <code>.env</code> file. The
          shell wins over what is saved here, and that wins over <code>.env</code>.
        </p>
        <button type="button" onClick={refresh}>
          Check again
        </button>
        {loadError && <Notice level="error">Could not load the Connections: {loadError}</Notice>}
        {error && <Notice level="error">Could not load the Providers: {error}</Notice>}
        {!list && !error && <p role="status">Loading Providers…</p>}
        <ul className="settings-list">
          {list?.map((p) => (
            <ProviderConnection key={p.id} provider={p} saved={saved} onSaved={onSaved} />
          ))}
        </ul>
      </details>
    </section>
  );
}
