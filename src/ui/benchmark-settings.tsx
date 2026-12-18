/**
 * A Benchmark's settings, each saved on its own into `benchmark.yaml`: its Run Inputs, its judges, its Simulated
 * Operator, and its Trial Confinement settings, what its Trials may reach, see and take.
 */
import { useState, type FormEvent } from "react";
import type { BenchmarkDraft } from "../engine/index.js";
import { DEFAULT_TIME_LIMIT_MINUTES } from "../engine/grader-kinds.js";
import { PANEL } from "../engine/judge-panel.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { api } from "./api.js";
import { ModelProfileSelect } from "./model-profile-select.js";
import { RunInputsFields } from "./run-inputs-fields.js";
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
      await api.benchmarks.setSettings(benchmark.id, {
        ...settingsDoc(form),
        // Saved with them, but set in its own form.
        ...(benchmark.simulatedOperator ? { simulatedOperator: benchmark.simulatedOperator } : {}),
      });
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

/** Saves one setting of a Benchmark: what is typed is kept until it is saved, and the file's value shown until then. */
function useSetting<T>(stored: T, write: (value: T) => Promise<unknown>) {
  const [typed, setTyped] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  return {
    value: typed ?? stored,
    changed: typed !== null,
    error,
    saved,
    set: (value: T) => {
      setTyped(value);
      setSaved(false);
    },
    async save(event: FormEvent) {
      event.preventDefault();
      try {
        await write(typed ?? stored);
        setTyped(null);
        setError(null);
        setSaved(true);
        benchmarksChanged();
      } catch (e) {
        setError(failureOf(e).message);
      }
    },
  };
}

export function RunInputsForm({ benchmark }: { benchmark: BenchmarkDraft }) {
  const setting = useSetting<RunInputDecl[]>(benchmark.inputs, (inputs) =>
    api.benchmarks.setInputs(benchmark.id, inputs),
  );
  return (
    <form aria-label="Run Inputs" onSubmit={(e) => void setting.save(e)}>
      <fieldset>
        <legend>Run Inputs</legend>
        <p className="field-note">
          What each Benchmark Case gives the Workflow when a Trial starts. A Workflow measured on this Benchmark must
          declare them too. A Benchmark Case whose values no longer match says so until you change it.
        </p>
        <RunInputsFields inputs={setting.value} onChange={setting.set} />
        <button type="submit" disabled={!setting.changed}>
          Save Run Inputs
        </button>
        {setting.saved && <p role="status">Saved.</p>}
        {setting.error && <p role="alert">{setting.error}</p>}
      </fieldset>
    </form>
  );
}

/** The Benchmark's one judge, or the members of its Judge Panel. */
function JudgeFields({ judges, onChange }: { judges: string[]; onChange(judges: string[]): void }) {
  const one = judges.length === 1;
  return (
    <>
      {judges.map((judge, i) => (
        <div key={i}>
          <ModelProfileSelect
            label={one ? "Judge" : `Judge ${i + 1}`}
            value={judge}
            onChange={(name) => onChange(judges.with(i, name))}
          />
          {!one && (
            <button type="button" onClick={() => onChange(judges.toSpliced(i, 1))}>
              Remove judge {i + 1}
            </button>
          )}
        </div>
      ))}
      {judges.length < PANEL.largest && (
        <button type="button" onClick={() => onChange([...judges, ""])}>
          Add a judge
        </button>
      )}
      <small>
        Every Judge Grader Case of this Benchmark is graded by these. Name one judge, or a Judge Panel of{" "}
        {PANEL.smallest} to {PANEL.largest} from at least {PANEL.providers} Providers, which grades by majority, or by
        the mean for scores.
      </small>
    </>
  );
}

export function JudgesForm({ benchmark }: { benchmark: BenchmarkDraft }) {
  const setting = useSetting<string[]>(benchmark.judges.length ? benchmark.judges : [""], (judges) =>
    api.benchmarks.setJudges(benchmark.id, judges.filter(Boolean)),
  );
  return (
    <form aria-label="Judges" onSubmit={(e) => void setting.save(e)}>
      <fieldset>
        <legend>Judges</legend>
        <p className="field-note">The Model Profiles that grade this Benchmark&apos;s Judge Grader Cases.</p>
        <JudgeFields judges={setting.value} onChange={setting.set} />
        <button type="submit" disabled={!setting.changed || !setting.value.some(Boolean)}>
          Save judges
        </button>
        {setting.saved && <p role="status">Saved.</p>}
        {setting.error && <p role="alert">{setting.error}</p>}
      </fieldset>
    </form>
  );
}

export function SimulatedOperatorForm({ benchmark }: { benchmark: BenchmarkDraft }) {
  const setting = useSetting<string>(benchmark.simulatedOperator ?? "", (name) =>
    api.benchmarks.setSettings(benchmark.id, {
      ...settingsDoc(settingsForm(benchmark)),
      ...(name ? { simulatedOperator: name } : {}),
    }),
  );
  return (
    <form aria-label="Simulated Operator" onSubmit={(e) => void setting.save(e)}>
      <fieldset>
        <legend>Simulated Operator</legend>
        <p className="field-note">
          The Model Profile that answers the Operator Questions of this Benchmark&apos;s Trials, as a person would. It
          is needed when a Step of the Workflow may ask.
        </p>
        <ModelProfileSelect label="Simulated Operator" value={setting.value} onChange={setting.set} />
        <button type="submit" disabled={!setting.changed}>
          Save Simulated Operator
        </button>
        {setting.saved && <p role="status">Saved.</p>}
        {setting.error && <p role="alert">{setting.error}</p>}
      </fieldset>
    </form>
  );
}
