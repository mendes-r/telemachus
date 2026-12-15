/** A Benchmark's Trial Confinement settings: what its Trials may reach, see and take. Saving writes `benchmark.yaml`. */
import { useState, type FormEvent } from "react";
import type { BenchmarkDraft } from "../engine/index.js";
import { DEFAULT_TIME_LIMIT_MINUTES } from "../engine/grader-kinds.js";
import { api } from "./api.js";
import { settingsDoc, settingsForm, type SettingsForm } from "./benchmark-settings-form.js";
import { failureOf } from "./model-profile-refusal.js";
import { benchmarksChanged } from "./use-fetched.js";

export function BenchmarkSettingsForm({ benchmark }: { benchmark: BenchmarkDraft }) {
  /** What has been typed; the file's settings until something is. */
  const [typed, setTyped] = useState<SettingsForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = typed ?? settingsForm(benchmark);
  const change = (changes: Partial<SettingsForm>) => setTyped({ ...form, ...changes });

  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await api.benchmarks.setSettings(benchmark.id, settingsDoc(form));
      setTyped(null);
      setError(null);
      benchmarksChanged();
    } catch (e) {
      setError(failureOf(e).message);
    }
  }

  return (
    <form aria-label="Trial Confinement" onSubmit={save}>
      <fieldset>
        <legend>Trial Confinement</legend>
        <p className="field-note">
          What the shells, MCP servers and Graders of this Benchmark&apos;s Trials are held to. A Run unconfined holds
          to the time limit only.
        </p>
        <label>
          Allowed hosts
          <textarea value={form.allowedHosts} onChange={(e) => change({ allowedHosts: e.target.value })} />
          <small>
            One to a line, as <code>registry.npmjs.org</code> or <code>localhost:3000</code>. With none there is no
            network.
          </small>
        </label>
        <label>
          Allowed environment variables
          <textarea value={form.allowedEnv} onChange={(e) => change({ allowedEnv: e.target.value })} />
          <small>
            Names, one to a line, passed on besides <code>PATH</code>, <code>HOME</code> and <code>LANG</code>. Their
            values stay on each machine.
          </small>
        </label>
        <label>
          Time limit per Trial, in minutes
          <input
            type="number"
            min={0}
            step="any"
            placeholder={String(DEFAULT_TIME_LIMIT_MINUTES)}
            value={form.timeLimitMinutes}
            onChange={(e) => change({ timeLimitMinutes: e.target.value })}
          />
        </label>
        <button type="submit" disabled={!typed}>
          Save settings
        </button>
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  );
}
