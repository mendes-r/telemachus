/**
 * The form of one Benchmark Case: what it starts from (a commit or its Starting Files), its Run Inputs, its Grader and
 * its reference.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import type { BenchmarkCaseDraft, BenchmarkDraft, Commit } from "../engine/index.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS } from "../engine/grader-kinds.js";
import { api } from "./api.js";
import {
  caseDoc,
  caseForm,
  GRADER_KINDS,
  usesReference,
  withStart,
  type CaseForm,
  type GraderForms,
  type ReferenceKind,
  type StartKind,
} from "./benchmark-case-form.js";
import { when } from "./format.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { ModelProfileSelect } from "./model-profile-select.js";
import { entryStarted, NO_ENTRY, StartingFilesField } from "./starting-files-field.js";

const COMMITS = "benchmark-commits";

function CommitField({
  label,
  value,
  required,
  onChange,
}: {
  label: string;
  value: string;
  required?: boolean;
  onChange(value: string): void;
}) {
  return (
    <label>
      {label}
      <input type="text" list={COMMITS} required={required} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** The fields of each kind of Grader. */
const GRADER_FIELDS: {
  [K in keyof GraderForms]: (value: GraderForms[K], onChange: (value: GraderForms[K]) => void) => ReactNode;
} = {
  command: (value, onChange) => (
    <>
      <label>
        Setup command (optional)
        <textarea value={value.setup} onChange={(e) => onChange({ ...value, setup: e.target.value })} />
      </label>
      <label>
        Grader command
        <textarea value={value.run} onChange={(e) => onChange({ ...value, run: e.target.value })} />
        <small>Exit code 0 passes. A last line like {'{"score": 0.5}'} gives a score instead.</small>
      </label>
      <label>
        Timeout in seconds
        <input
          type="number"
          min="1"
          step="any"
          placeholder={String(DEFAULT_GRADER_TIMEOUT_SECONDS)}
          value={value.timeoutSeconds}
          onChange={(e) => onChange({ ...value, timeoutSeconds: e.target.value })}
        />
      </label>
    </>
  ),
  "output-field": (value, onChange) => (
    <>
      <label>
        Output field
        <input type="text" value={value.field} onChange={(e) => onChange({ ...value, field: e.target.value })} />
        <small>Read from the Output of the Step the Trial ended on. Every Step that can end it must declare it.</small>
      </label>
      <label>
        Match
        <select
          value={value.match}
          onChange={(e) => onChange({ ...value, match: e.target.value as typeof value.match })}
        >
          <option value="equals">Exact value</option>
          <option value="pattern">Pattern (text only)</option>
        </select>
      </label>
      <label>
        {value.match === "pattern" ? "Regular expression" : "Expected value"}
        <input type="text" value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} />
        {value.match === "equals" && <small>For a yes/no field, write yes or no.</small>}
      </label>
    </>
  ),
  judge: (value, onChange) => (
    <>
      <label>
        Rubric
        <textarea value={value.rubric} onChange={(e) => onChange({ ...value, rubric: e.target.value })} />
        <small>
          The judge sees what one Trial changed and its final Output, never its transcript, and grades it against this.
        </small>
      </label>
      <label>
        Grade
        <select
          value={value.scale}
          onChange={(e) => onChange({ ...value, scale: e.target.value as typeof value.scale })}
        >
          <option value="pass-fail">Pass or fail</option>
          <option value="score">A score from 0 to 1</option>
        </select>
      </label>
    </>
  ),
};

function graderFields<K extends keyof GraderForms>(
  kind: K,
  { graders, ...form }: CaseForm,
  onChange: (f: CaseForm) => void,
) {
  return GRADER_FIELDS[kind](graders[kind], (fields) => onChange({ ...form, graders: { ...graders, [kind]: fields } }));
}

function GraderFieldset({
  form,
  onChange,
  judge,
  onJudge,
}: {
  form: CaseForm;
  onChange(form: CaseForm): void;
  /** The Benchmark's judge, by Model Profile name. */
  judge: string;
  onJudge(name: string): void;
}) {
  const { kind } = form;
  return (
    <fieldset>
      <legend>Grader</legend>
      <label>
        Grader type
        <select value={kind} onChange={(e) => onChange({ ...form, kind: e.target.value as CaseForm["kind"] })}>
          {Object.entries(GRADER_KINDS).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {graderFields(kind, form, onChange)}
      {kind === "judge" && (
        <>
          <ModelProfileSelect label="Judge" value={judge} onChange={onJudge} />
          <small>
            One judge grades every Judge Grader Case of this Benchmark: changing it here changes it for all.
          </small>
        </>
      )}
    </fieldset>
  );
}

export function CaseEditor({
  benchmark,
  stored,
  commits,
  onSaved,
  onCancel,
}: {
  benchmark: BenchmarkDraft;
  /** The Case being changed; without it, a new one is added. */
  stored?: BenchmarkCaseDraft;
  commits: Commit[];
  onSaved(): void;
  onCancel?(): void;
}) {
  const [id, setId] = useState(stored?.id ?? "");
  const [form, setForm] = useState(() => caseForm(stored ?? { commit: commits[0]?.commit ?? "" }));
  const [judge, setJudge] = useState(benchmark.judges[0] ?? "");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  const [entry, setEntry] = useState(NO_ENTRY);
  const startingFiles = stored?.startingFiles.length ?? 0;
  const reference = (changes: Partial<CaseForm["reference"]>) =>
    setForm({ ...form, reference: { ...form.reference, ...changes } });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (form.start === "files" && entryStarted(entry)) {
      setFailure({ message: "Add the Starting File you have begun, or clear it, then save." });
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      const doc = caseDoc(benchmark.inputs, form);
      // First, so that a judge that can't be one leaves nothing half saved.
      if (form.kind === "judge" && judge && judge !== benchmark.judges[0])
        await api.benchmarks.setJudges(benchmark.id, [judge]);
      if (stored) await api.benchmarks.saveCase(benchmark.id, stored.id, doc);
      else await api.benchmarks.addCase(benchmark.id, { ...doc, id });
      onSaved();
    } catch (e) {
      setFailure(failureOf(e));
    }
    setSaving(false);
  }

  return (
    <form aria-label={stored ? `Edit Benchmark Case ${stored.id}` : "New Benchmark Case"} onSubmit={save}>
      <datalist id={COMMITS}>
        {commits.map((c) => (
          <option key={c.commit} value={c.commit}>
            {c.commit.slice(0, 7)} {c.message} ({when(c.date)})
          </option>
        ))}
      </datalist>
      {!stored && (
        <label>
          Benchmark Case name
          <input type="text" required value={id} onChange={(e) => setId(e.target.value)} />
        </label>
      )}
      <label>
        Starts from
        <select value={form.start} onChange={(e) => setForm(withStart(form, e.target.value as StartKind))}>
          <option value="commit">A commit</option>
          <option value="files">Starting Files</option>
        </select>
      </label>
      {form.start === "commit" ? (
        <>
          <CommitField label="Commit" value={form.commit} onChange={(commit) => setForm({ ...form, commit })} />
          {startingFiles > 0 && (
            <p role="status">
              Saving deletes this Benchmark Case's {startingFiles === 1 ? "Starting File" : "Starting Files"} (
              {startingFiles}).
            </p>
          )}
        </>
      ) : (
        // Reading a file takes a moment, in which the form may change.
        <StartingFilesField form={form} onChange={setForm} entry={entry} onEntry={setEntry} />
      )}
      {benchmark.inputs.map((input) => {
        const value = form.values[input.name];
        const set = (next: string | boolean) => setForm({ ...form, values: { ...form.values, [input.name]: next } });
        return input.type === "boolean" ? (
          <label key={input.name} className="checkbox">
            <input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} />
            {input.name}
          </label>
        ) : (
          <label key={input.name}>
            {input.name}
            {input.required ? " *" : ""}
            {input.type === "number" ? (
              <input
                type="number"
                step="any"
                required={input.required}
                value={String(value ?? "")}
                onChange={(e) => set(e.target.value)}
              />
            ) : (
              <textarea required={input.required} value={String(value ?? "")} onChange={(e) => set(e.target.value)} />
            )}
            {input.description && <small>{input.description}</small>}
          </label>
        );
      })}
      <GraderFieldset form={form} onChange={setForm} judge={judge} onJudge={setJudge} />
      {usesReference(form.kind) && (
        <fieldset>
          <legend>Reference solution (optional)</legend>
          <label>
            Reference
            <select value={form.reference.kind} onChange={(e) => reference({ kind: e.target.value as ReferenceKind })}>
              <option value="none">None</option>
              {form.start === "commit" && <option value="commit">A commit</option>}
              <option value="patch">A patch</option>
            </select>
          </label>
          {form.reference.kind === "commit" && (
            <CommitField
              label="Reference commit"
              required
              value={form.reference.commit}
              onChange={(c) => reference({ commit: c })}
            />
          )}
          {form.reference.kind === "patch" && (
            <label>
              Reference patch
              <textarea required value={form.reference.patch} onChange={(e) => reference({ patch: e.target.value })} />
            </label>
          )}
        </fieldset>
      )}
      {!stored && usesReference(form.kind) && (
        <p>
          Put hidden files, such as tests, under <code>cases/{id || "<name>"}/</code> in this Benchmark's folder.
        </p>
      )}
      <button type="submit" disabled={saving}>
        Save Benchmark Case
      </button>
      {onCancel && (
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      )}
      {failure && <p role="alert">{failure.message}</p>}
    </form>
  );
}
