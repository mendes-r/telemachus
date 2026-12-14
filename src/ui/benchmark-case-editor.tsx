/** The form of one Benchmark Case: the commit it starts from, its Run Inputs, its Grader and its reference. */
import { useState, type FormEvent, type ReactNode } from "react";
import type { BenchmarkCaseDraft, BenchmarkDraft, Commit } from "../engine/index.js";
import { api } from "./api.js";
import {
  caseDoc,
  caseForm,
  GRADER_KINDS,
  type CaseForm,
  type GraderForms,
  type ReferenceKind,
} from "./benchmark-case-form.js";
import { when } from "./format.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";

const COMMITS = "benchmark-commits";

function CommitField({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  return (
    <label>
      {label}
      <input type="text" list={COMMITS} required value={value} onChange={(e) => onChange(e.target.value)} />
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
          placeholder="600"
          value={value.timeoutSeconds}
          onChange={(e) => onChange({ ...value, timeoutSeconds: e.target.value })}
        />
      </label>
    </>
  ),
};

function GraderFieldset({ form, onChange }: { form: CaseForm; onChange(form: CaseForm): void }) {
  const { kind, graders } = form;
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
      {GRADER_FIELDS[kind](graders[kind], (fields) => onChange({ ...form, graders: { ...graders, [kind]: fields } }))}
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
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  const reference = (changes: Partial<CaseForm["reference"]>) =>
    setForm({ ...form, reference: { ...form.reference, ...changes } });

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFailure(null);
    try {
      const doc = caseDoc(benchmark.inputs, form);
      if (stored) await api.benchmarks.saveCase(benchmark.id, stored.id, doc);
      else await api.benchmarks.addCase(benchmark.id, { ...doc, id });
      onSaved();
    } catch (e) {
      setFailure(failureOf(e));
    }
    setSaving(false);
  }

  return (
    <form aria-label={stored ? `Edit Case ${stored.id}` : "New Benchmark Case"} onSubmit={save}>
      <datalist id={COMMITS}>
        {commits.map((c) => (
          <option key={c.commit} value={c.commit}>
            {c.commit.slice(0, 7)} {c.message} ({when(c.date)})
          </option>
        ))}
      </datalist>
      {!stored && (
        <label>
          Case name
          <input type="text" required value={id} onChange={(e) => setId(e.target.value)} />
        </label>
      )}
      <CommitField label="Commit" value={form.commit} onChange={(commit) => setForm({ ...form, commit })} />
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
      <GraderFieldset form={form} onChange={setForm} />
      <fieldset>
        <legend>Reference solution (optional)</legend>
        <label>
          Reference
          <select value={form.reference.kind} onChange={(e) => reference({ kind: e.target.value as ReferenceKind })}>
            <option value="none">None</option>
            <option value="commit">A commit</option>
            <option value="patch">A patch</option>
          </select>
        </label>
        {form.reference.kind === "commit" && (
          <CommitField
            label="Reference commit"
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
      {!stored && (
        <p>
          Put hidden files, such as tests, under <code>cases/{id || "<name>"}/</code> in this Benchmark's folder.
        </p>
      )}
      <button type="submit" disabled={saving}>
        Save Case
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
