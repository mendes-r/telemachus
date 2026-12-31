import { useState, type ReactNode } from "react";
import { canDecide, decidesBy, decidingField, decidingValues, transitionsFrom } from "../../engine/output-fields.js";
import { parallelPathsFrom } from "../../engine/parallel-paths.js";
import type { WorkflowProblem } from "../../engine/validation.js";
import {
  FIELD_TYPES,
  ITEM_FIELD_TYPES,
  type FieldType,
  type OutputField,
  type Workflow,
} from "../../engine/workflow-schema.js";
import * as form from "./form-state.js";
import { Notice } from "../notice.js";

export const TYPE_LABELS: Record<FieldType, string> = {
  text: "Text",
  number: "Number",
  "yes-no": "Yes/no",
  choice: "Choice",
  choices: "Choices",
  list: "List",
};

/**
 * A name that other things are tied to. What is typed is kept here and applied only when nothing else has the same
 * name, so a half-typed name never takes over another's Transitions.
 */
function NameInput({
  value,
  taken,
  taking,
  onChange,
  autoFocus,
  label,
}: {
  value: string;
  /** The names already in use by the others. */
  taken: string[];
  /** What to say when the typed name is one of them. */
  taking: (name: string) => string;
  onChange: (name: string) => void;
  autoFocus?: boolean;
  label?: string;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? value;
  const clash = typed !== null && taken.includes(typed);
  return (
    <>
      <input
        aria-label={label}
        value={text}
        autoFocus={autoFocus}
        onFocus={(e) => autoFocus && e.target.select()}
        aria-invalid={clash}
        onChange={(e) => {
          setTyped(e.target.value);
          if (!taken.includes(e.target.value)) onChange(e.target.value);
        }}
        onBlur={() => setTyped(null)}
      />
      {clash && <Notice level="error">{taking(text)}</Notice>}
    </>
  );
}

function Options({ field, onChange }: { field: OutputField; onChange: (next: OutputField) => void }) {
  const options = field.options ?? [];
  const set = (next: string[]) => onChange({ ...field, options: next });
  const [added, setAdded] = useState<number | null>(null);
  return (
    <div className="field-options" role="group" aria-label="Options">
      <span>Options</span>
      {options.map((option, i) => (
        <div key={i} className="field-option">
          <NameInput
            label={`Option ${i + 1}`}
            value={option}
            autoFocus={added === i}
            taken={options.filter((_, k) => k !== i)}
            taking={(name) => (name === "" ? "Another option is empty." : `"${name}" is already an option.`)}
            onChange={(name) => set(options.map((o, k) => (k === i ? name : o)))}
          />
          <button
            type="button"
            className="remove"
            aria-label={`Remove option ${option}`}
            title={`Remove option ${option}`}
            onClick={() => set(options.filter((_, k) => k !== i))}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="add"
        onClick={() => {
          setAdded(options.length);
          set([...options, form.unused("option", options)]);
        }}
      >
        Add option
      </button>
    </div>
  );
}

/**
 * Fields as one line each, of which one at a time opens to be edited. `items` marks the fields of a list's items, which
 * can't be lists themselves.
 */
function FieldList({
  fields,
  items,
  addLabel,
  decidedBy,
  problems,
  path = "",
  onChange,
}: {
  fields: OutputField[];
  items?: boolean;
  addLabel: string;
  /** The field that decides which Transitions are taken, which must stay required. */
  decidedBy?: string;
  /** Validation's problems with the Step's Output Fields, each naming the path of its field. */
  problems: readonly WorkflowProblem[];
  /** What the paths of these fields start with: the list's name and a dot, for the fields of its items. */
  path?: string;
  /** `changed` is the position of the one field edited in place, if that is what happened. */
  onChange: (fields: OutputField[], changed?: number) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  const set = (i: number, next: OutputField) =>
    onChange(
      fields.map((f, k) => (k === i ? next : f)),
      i,
    );
  const move = (i: number, by: number) => {
    const next = [...fields];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    setOpen(i + by);
    setAdded(null);
    onChange(next);
  };
  return (
    <>
      <ul className="field-list">
        {fields.map((field, i) => {
          const isOpen = open === i;
          // Said on the field's row, so it shows while the field is closed: its own problems, then its items'.
          const own = `${path}${field.name}`;
          const problem = problems.find((p) => p.field === own) ?? problems.find((p) => p.field?.startsWith(`${own}.`));
          const decides = !items && decidedBy === field.name && canDecide(field);
          return (
            <li key={i}>
              <button
                type="button"
                className="field-line"
                aria-expanded={isOpen}
                onClick={() => {
                  setOpen(isOpen ? null : i);
                  setAdded(null);
                }}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor">
                  <path d={isOpen ? "M5 9l7 7 7-7" : "M9 5l7 7-7 7"} strokeWidth="2.5" />
                </svg>
                <span className="field-name">{field.name || "(no name)"}</span>
                <small>
                  {TYPE_LABELS[field.type]}
                  {!field.required && ", optional"}
                </small>
              </button>
              {problem && (
                <Notice level="error" className="field-problem">
                  {problem.message}
                </Notice>
              )}
              {isOpen && (
                <div className="field-body">
                  <label>
                    Name
                    <NameInput
                      value={field.name}
                      autoFocus={added === i}
                      taken={fields.filter((_, k) => k !== i).map((f) => f.name)}
                      taking={(name) => `Another field is already called "${name}".`}
                      onChange={(name) => set(i, { ...field, name })}
                    />
                  </label>
                  <label>
                    Type
                    <select
                      value={field.type}
                      onChange={(e) => set(i, form.retype(field, e.target.value as FieldType))}
                    >
                      {(items ? ITEM_FIELD_TYPES : FIELD_TYPES).map((type) => (
                        <option key={type} value={type}>
                          {TYPE_LABELS[type]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(field.type === "choice" || field.type === "choices") && (
                    <Options field={field} onChange={(next) => set(i, next)} />
                  )}
                  {field.type === "list" && (
                    <label>
                      Items are
                      <select
                        value={field.fields ? "fields" : "text"}
                        onChange={(e) => {
                          const { fields: _drop, ...rest } = field;
                          set(i, e.target.value === "fields" ? { ...rest, fields: [] } : rest);
                        }}
                      >
                        <option value="text">Text</option>
                        <option value="fields">Fields</option>
                      </select>
                    </label>
                  )}
                  <label>
                    What goes here
                    <textarea
                      rows={2}
                      value={field.description ?? ""}
                      onChange={(e) => set(i, { ...field, description: e.target.value || undefined })}
                    />
                  </label>
                  <label className="field-required">
                    <input
                      type="checkbox"
                      checked={field.required}
                      disabled={decides}
                      onChange={(e) => set(i, { ...field, required: e.target.checked })}
                    />{" "}
                    Required
                  </label>
                  {decides && <small>It decides the next Step, so it is always required.</small>}
                  {field.type === "list" && field.fields && (
                    <div role="group" aria-label="Each item" className="field-items">
                      <span>Each item</span>
                      <FieldList
                        items
                        addLabel="Add item field"
                        problems={problems}
                        path={`${own}.`}
                        fields={field.fields}
                        onChange={(next) => set(i, { ...field, fields: next as typeof field.fields })}
                      />
                    </div>
                  )}
                  <div className="field-actions">
                    <button type="button" disabled={i === 0} onClick={() => move(i, -1)}>
                      Move up
                    </button>
                    <button type="button" disabled={i === fields.length - 1} onClick={() => move(i, 1)}>
                      Move down
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => {
                        setOpen(null);
                        onChange(fields.filter((_, k) => k !== i));
                      }}
                    >
                      Remove field
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="add"
        onClick={() => {
          setOpen(fields.length);
          setAdded(fields.length);
          onChange([
            ...fields,
            {
              name: form.unused(
                "field",
                fields.map((f) => f.name),
              ),
              type: "text",
              required: true,
            },
          ]);
        }}
      >
        {addLabel}
      </button>
    </>
  );
}

type Props = { workflow: Workflow; stepId: string; onChange: (next: Workflow) => void };

export const Section = ({ name, children }: { name: string; children: ReactNode }) => (
  <section aria-label={name} className="step-resources">
    <h4>{name}</h4>
    {children}
  </section>
);

/** What a Step hands on: free text, or the fields it declares. */
export function OutputSection({
  workflow,
  stepId,
  onChange,
  onNotice,
  problems = [],
}: Props & { onNotice?: (notes: string[]) => void; problems?: readonly WorkflowProblem[] }) {
  const step = workflow.steps.find((s) => s.id === stepId);
  if (!step) return null;
  const edit = (fields: OutputField[], changed?: number) => {
    const next = form.setFields(workflow, stepId, fields, changed);
    onChange(next);
    // Without a deciding field every Transition is taken, which is not what was asked for.
    if (decidingField(step) && form.nextStepIs(next, stepId) === "all" && transitionsFrom(next, stepId).length > 1)
      onNotice?.([
        `"${step.decidedBy}" no longer decides the next Step of ${stepId}, so all its Transitions are taken now.`,
      ]);
  };
  return (
    <Section name="Output">
      {step.output.fields.length === 0 && <p className="none">Free text. Add a field to ask for specific values.</p>}
      <FieldList
        addLabel="Add field"
        fields={step.output.fields}
        decidedBy={step.decidedBy}
        problems={problems}
        onChange={edit}
      />
    </Section>
  );
}

const WAYS: { way: form.NextStep; label: string }[] = [
  { way: "all", label: "Start all" },
  { way: "one", label: "One value decides" },
  { way: "several", label: "Several choices decide" },
];

/** For a Step with several Transitions: whether all are taken or a field decides, and where each of its values leads. */
export function NextStepSection({ workflow, stepId, onChange }: Props) {
  const step = workflow.steps.find((s) => s.id === stepId);
  const out = transitionsFrom(workflow, stepId);
  if (!step || out.length < 2) return null;
  const now = form.nextStepIs(workflow, stepId);
  const field = decidingField(step);
  const candidates = step.output.fields.filter(canDecide);
  const joining = parallelPathsFrom(workflow, stepId)?.joining;
  const meet = `all of them must meet at ${joining ? `the Joining Step ${joining}` : "one Joining Step"}`;
  const is = field && decidesBy(field);
  return (
    <Section name="Next Step">
      <div role="radiogroup" aria-label="How the Run goes on" className="next-step-ways">
        {WAYS.map(({ way, label }) => (
          <label key={way} className="field-required">
            <input
              type="radio"
              name={`next-step:${stepId}`}
              checked={now === way}
              onChange={() => onChange(form.setNextStep(workflow, stepId, way))}
            />{" "}
            {label}
          </label>
        ))}
      </div>
      <p className="none">
        {now === "all" && `Every Transition is taken. Each starts a Parallel Path, and ${meet}.`}
        {now === "one" &&
          `One value is picked. If it leads to several Steps, each starts a Parallel Path, and ${meet}.`}
        {now === "several" &&
          `One or more values are picked. Every Step they lead to starts a Parallel Path, and ${meet}.`}
        {!now && `"${step.decidedBy}" can't decide: it must be a required Choice, Choices or Yes/no field.`}
        {now === "all" && candidates.length === 0 && " To have a field decide instead adds one to the Output."}
      </p>
      {now !== "all" && candidates.length > 0 && (
        <label className="route-row">
          Decided by
          <select
            value={field?.name ?? ""}
            onChange={(e) => onChange(form.setDecidedBy(workflow, stepId, e.target.value))}
          >
            <option value="" disabled>
              Choose a field
            </option>
            {candidates.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {field &&
        decidingValues(field).map((value) => (
          <div
            key={value}
            role="group"
            aria-label={`When ${field.name} ${is} ${value}, go to`}
            className="route-row route-value"
          >
            <span>{value}</span>
            <div>
              {out.map((t) => (
                <label key={t.to} className="field-required">
                  <input
                    type="checkbox"
                    checked={!!t.when?.includes(value)}
                    onChange={(e) => onChange(form.setRoute(workflow, stepId, value, t.to, e.target.checked))}
                  />{" "}
                  {t.to}
                </label>
              ))}
              {!out.some((t) => t.when?.includes(value)) && <small>Nowhere yet</small>}
            </div>
          </div>
        ))}
    </Section>
  );
}
