/** The fields of a Reference Run's criteria: the kind of Grader and what that kind needs. */
import type { ReactNode } from "react";
import { DEFAULT_GRADER_TIMEOUT_SECONDS } from "../engine/grader-kinds.js";
import { GRADER_KINDS, type GraderForm, type GraderForms } from "./grader-form.js";

/** The fields of each kind of Grader. */
const GRADER_FIELDS: {
  [K in keyof GraderForms]: (value: GraderForms[K], onChange: (value: GraderForms[K]) => void) => ReactNode;
} = {
  command: (value, onChange) => (
    <>
      <label>
        Setup command (optional)
        <textarea
          className="code"
          value={value.setup}
          onChange={(e) => onChange({ ...value, setup: e.target.value })}
        />
      </label>
      <label>
        Grader command
        <textarea className="code" value={value.run} onChange={(e) => onChange({ ...value, run: e.target.value })} />
        <small>
          Exit code 0 passes. A last line like <code>{'{"score": 0.5}'}</code> gives a score instead.
        </small>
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
        <small>Read from the Output of the Step the Run ended on. Every Step that can end it must declare it.</small>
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
        What a good result is
        <textarea value={value.rubric} onChange={(e) => onChange({ ...value, rubric: e.target.value })} />
        <small>
          The judge grades against this. It sees what the Run changed and its final Output, never its transcript. The
          Benchmark's judges are named under Settings in Benchmark mode.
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

function kindFields<K extends keyof GraderForms>(
  kind: K,
  { graders, ...form }: GraderForm,
  onChange: (f: GraderForm) => void,
) {
  return GRADER_FIELDS[kind](graders[kind], (fields) => onChange({ ...form, graders: { ...graders, [kind]: fields } }));
}

/**
 * What a good result is: the kind of Grader, and its fields. `noJudge` is for a Benchmark that names no judge: its judge
 * Grader can't be chosen, and the reason is said beside the Grader's kind.
 */
export function GraderFieldset({
  form,
  onChange,
  noJudge = false,
}: {
  form: GraderForm;
  onChange(form: GraderForm): void;
  noJudge?: boolean;
}) {
  return (
    <fieldset>
      <legend>Criteria</legend>
      <label>
        Grader type
        <select value={form.kind} onChange={(e) => onChange({ ...form, kind: e.target.value as GraderForm["kind"] })}>
          {Object.entries(GRADER_KINDS).map(([value, { label }]) => (
            <option key={value} value={value} disabled={noJudge && value === "judge"}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {kindFields(form.kind, form, onChange)}
    </fieldset>
  );
}
