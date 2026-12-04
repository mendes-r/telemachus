import { Fragment, useState, type ReactNode, type RefObject } from "react";
import type { Inventory } from "../../engine/index.js";
import { PROVIDERS, type Workflow } from "../../engine/workflow-schema.js";
import * as form from "./form-state.js";
import { SkillsPart, ToolsPart } from "./step-resources.js";

type Props = { workflow: Workflow; inventory: Inventory | null; onChange: (next: Workflow) => void };
const providers = [...PROVIDERS];

/**
 * A field for a whole number of 1 or more. It keeps what is typed, applies the number once it is valid, says why while it
 * isn't, and puts the real value back when you leave it. `scope` names what the value belongs to, so text typed for one
 * Step is never shown for another.
 */
function WholeNumberField({
  label,
  value,
  scope,
  onChange,
}: {
  label: string;
  value: number;
  scope: string;
  onChange: (n: number) => void;
}) {
  const [typed, setTyped] = useState<{ scope: string; text: string } | null>(null);
  const isValid = (text: string) => text.trim() !== "" && Number.isInteger(Number(text)) && Number(text) >= 1;
  const text = typed?.scope === scope ? typed.text : String(value);
  return (
    <>
      <label>
        {label}{" "}
        <input
          inputMode="numeric"
          value={text}
          aria-invalid={!isValid(text)}
          onChange={(e) => {
            setTyped({ scope, text: e.target.value });
            if (isValid(e.target.value)) onChange(Number(e.target.value));
          }}
          onBlur={() => setTyped(null)}
        />
      </label>
      {!isValid(text) && <span role="alert"> Enter a whole number, 1 or more.</span>}
    </>
  );
}

/** A closed section of the Step panel, summarising its value. It opens itself when it gets a problem. */
export function Section({
  title,
  summary,
  problem = false,
  children,
}: {
  title: string;
  summary: string;
  problem?: boolean;
  children: ReactNode;
}) {
  const [state, setState] = useState({ open: problem, problem });
  if (state.problem !== problem) setState({ open: state.open || problem, problem });
  return (
    <details
      className="step-section"
      aria-label={title}
      open={state.open}
      onToggle={(e) => {
        const open = e.currentTarget.open;
        setState((s) => ({ ...s, open }));
      }}
    >
      <summary>
        <strong>{title}</strong> <span className={problem ? "summary-problem" : undefined}>{summary}</span>
      </summary>
      {children}
    </details>
  );
}

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function ModelFields({
  value,
  onChange,
  label,
}: {
  value: { provider: string; name: string };
  onChange: (v: { provider: (typeof PROVIDERS)[number]; name: string }) => void;
  label: string;
}) {
  return (
    <fieldset aria-label={label} className="model-fields">
      <legend>{label}</legend>
      <label>
        Provider{" "}
        <select
          value={value.provider}
          onChange={(e) => onChange({ provider: e.target.value as (typeof PROVIDERS)[number], name: value.name })}
        >
          {providers.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </label>
      <label>
        Model name{" "}
        <input
          value={value.name}
          onChange={(e) => onChange({ provider: value.provider as (typeof PROVIDERS)[number], name: e.target.value })}
        />
      </label>
    </fieldset>
  );
}

/** Step panel: the body (name, model, instruction), then Skills and Tools, then the rest in closed sections. */
export function StepPanel({
  workflow,
  inventory,
  stepId,
  onChange,
  onRenamed,
  problemSections,
  skillsRef,
  toolsRef,
}: Props & {
  stepId: string;
  onRenamed: (id: string) => void;
  problemSections: Set<form.StepSection>;
  skillsRef: RefObject<HTMLElement | null>;
  toolsRef: RefObject<HTMLElement | null>;
}) {
  const stepIndex = workflow.steps.findIndex((s) => s.id === stepId);
  const step = workflow.steps[stepIndex];
  // What is typed in a field belongs to the Step it was typed for. Not keyed by Step: a rename moves the selection to
  // the new id, and remounting then would drop focus from the field being typed in.
  const [idEdit, setIdEdit] = useState<{ for: string; text: string } | null>(null);
  const [schemaEdit, setSchemaEdit] = useState<{ for: string; text: string; error: string } | null>(null);
  // Eval ids work the same way, keyed by the Step and the Eval id they were typed for. Eval rows are keyed by position
  // so a rename doesn't remount the row and drop focus.
  const [evalIdEdit, setEvalIdEdit] = useState<{ step: string; eval: string; text: string } | null>(null);
  if (!step) return null;
  const idText = idEdit?.for === step.id ? idEdit.text : step.id;
  const idProblem = form.stepIdProblem(workflow, step.id, idText);
  const schemaText = schemaEdit?.for === step.id ? schemaEdit.text : null;
  const schemaError = schemaEdit?.for === step.id ? schemaEdit.error : "";
  const patch = (p: Partial<typeof step>) => onChange(form.patchStep(workflow, step.id, p));
  const others = workflow.steps.filter((s) => s.id !== step.id);
  const jsonText =
    schemaText ??
    (step.output.type === "json" ? JSON.stringify(step.output.schema, null, 2) : '{\n  "type": "object"\n}');

  return (
    <fieldset aria-label="Step settings">
      <legend>Step {step.id}</legend>
      <p>
        <label>
          Name{" "}
          <input
            value={idText}
            aria-invalid={idProblem !== null}
            onChange={(e) => {
              const text = e.target.value;
              setIdEdit({ for: step.id, text });
              if (form.stepIdProblem(workflow, step.id, text) !== null || text === step.id) return;
              onChange(form.renameStep(workflow, step.id, text));
              onRenamed(text);
            }}
            onBlur={() => setIdEdit(null)}
          />
        </label>
        {idProblem && <span role="alert"> {idProblem}</span>}
      </p>
      <ModelFields label="Model" value={step.model} onChange={(model) => patch({ model })} />
      <p>
        <label>
          Instruction
          <br />
          <textarea
            placeholder="What this Step should do."
            rows={6}
            cols={60}
            value={step.instruction}
            onChange={(e) => patch({ instruction: e.target.value })}
          />
        </label>
      </p>

      {/* Keyed by position like the sections below, so an open picker doesn't follow the selection. */}
      <Fragment key={`parts-${stepIndex}`}>
        <SkillsPart workflow={workflow} inventory={inventory} step={step} onChange={onChange} sectionRef={skillsRef} />
        <ToolsPart workflow={workflow} inventory={inventory} step={step} onChange={onChange} sectionRef={toolsRef} />
      </Fragment>

      {/* Keyed by position, so a rename doesn't close them and selecting another Step does. */}
      <Fragment key={stepIndex}>
        <Section
          title="Output"
          summary={step.output.type === "json" ? "JSON" : "Text"}
          problem={problemSections.has("output") || schemaError !== ""}
        >
          <label>
            Output type{" "}
            <select
              value={step.output.type}
              onChange={(e) => {
                if (e.target.value === "text") patch({ output: { type: "text" } });
                else {
                  const r = form.parseJsonSchemaText(jsonText);
                  patch({ output: { type: "json", schema: r.ok ? r.schema : { type: "object" } } });
                }
              }}
            >
              <option value="text">Text</option>
              <option value="json">JSON</option>
            </select>
          </label>
          {step.output.type === "json" && (
            <p>
              <label>
                JSON schema
                <br />
                <textarea
                  rows={6}
                  cols={60}
                  value={jsonText}
                  onChange={(e) => {
                    const r = form.parseJsonSchemaText(e.target.value);
                    setSchemaEdit({ for: step.id, text: e.target.value, error: r.ok ? "" : r.error });
                    if (r.ok) patch({ output: { type: "json", schema: r.schema } });
                  }}
                />
              </label>
              {schemaError && <span role="alert"> {schemaError}</span>}
            </p>
          )}
        </Section>

        <Section title="Reads" summary={step.reads.join(", ") || "None"} problem={problemSections.has("reads")}>
          {others.length === 0 && <p>No other Steps.</p>}
          {others.map((o) => (
            <label key={o.id} className="block">
              <input
                type="checkbox"
                checked={step.reads.includes(o.id)}
                onChange={(e) => onChange(form.toggleRead(workflow, step.id, o.id, e.target.checked))}
              />{" "}
              {o.id}
            </label>
          ))}
          {step.reads
            .filter((r) => !others.some((o) => o.id === r))
            .map((r) => (
              <label key={r} className="block">
                <input
                  type="checkbox"
                  checked
                  onChange={() => onChange(form.toggleRead(workflow, step.id, r, false))}
                />{" "}
                {r} <strong>(no such Step)</strong>
              </label>
            ))}
        </Section>

        <Section
          title="Limits"
          summary={`${count(step.maxAttempts, "attempt")}, ${count(step.maxTurns, "Turn")}, then ${step.onExhausted}`}
          problem={problemSections.has("limits")}
        >
          <WholeNumberField
            label="Maximum attempts"
            value={step.maxAttempts}
            scope={step.id}
            onChange={(n) => patch({ maxAttempts: n })}
          />{" "}
          <WholeNumberField
            label="Maximum Turns"
            value={step.maxTurns}
            scope={step.id}
            onChange={(n) => patch({ maxTurns: n })}
          />{" "}
          <label>
            When attempts run out{" "}
            <select
              value={step.onExhausted}
              onChange={(e) => patch({ onExhausted: e.target.value as "fail" | "pause" })}
            >
              <option value="fail">fail the Run</option>
              <option value="pause">pause for the Operator</option>
            </select>
          </label>
        </Section>

        <Section
          title="Evals"
          summary={step.evals.map((e) => e.id).join(", ") || "None"}
          problem={problemSections.has("evals")}
        >
          {step.evals.map((ev, i) => {
            const evalIdText = evalIdEdit?.step === step.id && evalIdEdit.eval === ev.id ? evalIdEdit.text : ev.id;
            const evalIdProblem = form.evalIdProblem(workflow, step.id, ev.id, evalIdText);
            return (
              <div key={i} role="group" aria-label={`Eval ${ev.id}`}>
                <label>
                  Eval id{" "}
                  <input
                    value={evalIdText}
                    aria-invalid={evalIdProblem !== null}
                    onChange={(e) => {
                      const text = e.target.value;
                      setEvalIdEdit({ step: step.id, eval: ev.id, text });
                      if (form.evalIdProblem(workflow, step.id, ev.id, text) !== null || text === ev.id) return;
                      onChange(form.patchEval(workflow, step.id, ev.id, { id: text }));
                      setEvalIdEdit({ step: step.id, eval: text, text });
                    }}
                    onBlur={() => setEvalIdEdit(null)}
                  />
                </label>
                {evalIdProblem && <span role="alert"> {evalIdProblem}</span>}{" "}
                <label>
                  Eval type <strong>{ev.type}</strong>
                </label>
                <br />
                <label>
                  Rubric
                  <br />
                  <textarea
                    rows={3}
                    cols={60}
                    value={ev.rubric}
                    onChange={(e) => onChange(form.patchEval(workflow, step.id, ev.id, { rubric: e.target.value }))}
                  />
                </label>
                <br />
                <ModelFields
                  label="Judge model"
                  value={ev.model}
                  onChange={(model) => onChange(form.patchEval(workflow, step.id, ev.id, { model }))}
                />{" "}
                <button onClick={() => onChange(form.removeEval(workflow, step.id, ev.id))}>Remove Eval {ev.id}</button>
              </div>
            );
          })}
          <button onClick={() => onChange(form.addEval(workflow, step.id))}>Add Eval</button>
        </Section>
      </Fragment>
    </fieldset>
  );
}

const GUARDS = [
  { type: undefined, label: "None" },
  { type: "output-schema", label: "Output matches its schema" },
  { type: "operator-approval", label: "Operator approval" },
] as const;

/** Transition panel: its one Guard, or none. */
export function TransitionPanel({
  workflow,
  from,
  to,
  onChange,
}: Omit<Props, "inventory"> & { from: string; to: string }) {
  const t = workflow.transitions.find((x) => x.from === from && x.to === to);
  if (!t) return null;
  return (
    <fieldset aria-label="Transition settings">
      <legend>
        Transition {from} to {to}
      </legend>
      <fieldset aria-label="Guard">
        <legend>Guard</legend>
        {GUARDS.map((g) => (
          <label key={g.label}>
            <input
              type="radio"
              name="guard"
              checked={t.guard?.type === g.type}
              onChange={() => onChange(form.setGuard(workflow, from, to, g.type && { type: g.type }))}
            />{" "}
            {g.label}
          </label>
        ))}
      </fieldset>
    </fieldset>
  );
}

/** Workflow panel: Run Inputs. */
export function WorkflowPanel({
  workflow,
  problems,
  onChange,
}: Omit<Props, "inventory"> & { problems: form.DraftProblem[] }) {
  return (
    <Section title="Run Inputs" {...form.runInputsSection(workflow, problems)}>
      {workflow.inputs.length === 0 && <p>No Run Inputs declared.</p>}
      {workflow.inputs.map((i, k) => (
        <div key={k} role="group" aria-label={`Run Input ${k + 1}`}>
          <label>
            Input name{" "}
            <input value={i.name} onChange={(e) => onChange(form.patchInput(workflow, k, { name: e.target.value }))} />
          </label>{" "}
          <label>
            Input type{" "}
            <select
              value={i.type}
              onChange={(e) => onChange(form.patchInput(workflow, k, { type: e.target.value as typeof i.type }))}
            >
              <option>string</option>
              <option>number</option>
              <option>boolean</option>
            </select>
          </label>{" "}
          <label>
            Input description{" "}
            <input
              value={i.description ?? ""}
              onChange={(e) => onChange(form.patchInput(workflow, k, { description: e.target.value || undefined }))}
            />
          </label>{" "}
          <label>
            <input
              type="checkbox"
              checked={i.required}
              onChange={(e) => onChange(form.patchInput(workflow, k, { required: e.target.checked }))}
            />{" "}
            Required
          </label>{" "}
          <button onClick={() => onChange(form.removeInput(workflow, k))}>Remove Input {i.name}</button>
        </div>
      ))}
      <button onClick={() => onChange(form.addInput(workflow))}>Add Run Input</button>
    </Section>
  );
}
