import { useState } from "react";
import type { Inventory } from "../../engine/index.js";
import { workflowWarnings } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import { StepContext } from "./bound-panels.js";
import * as form from "./form-state.js";
import { ModelFields } from "./model-fields.js";
import { mcpToolOptions, skillOptions } from "./pickers.js";

type Props = { workflow: Workflow; inventory: Inventory | null; onChange: (next: Workflow) => void };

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
  /** `unlimited` shows as an empty, disabled field. */
  value: number | "unlimited";
  scope: string;
  onChange: (n: number) => void;
}) {
  const [typed, setTyped] = useState<{ scope: string; text: string } | null>(null);
  const isValid = (text: string) => text.trim() !== "" && Number.isInteger(Number(text)) && Number(text) >= 1;
  const unlimited = value === "unlimited";
  const text = unlimited ? "" : typed?.scope === scope ? typed.text : String(value);
  const invalid = !unlimited && !isValid(text);
  return (
    <>
      <label>
        {label}{" "}
        <input
          inputMode="numeric"
          value={text}
          disabled={unlimited}
          placeholder={unlimited ? "Unlimited" : undefined}
          aria-invalid={invalid}
          onChange={(e) => {
            setTyped({ scope, text: e.target.value });
            if (isValid(e.target.value)) onChange(Number(e.target.value));
          }}
          onBlur={() => setTyped(null)}
        />
      </label>
      {invalid && <span role="alert"> Enter a whole number, 1 or more.</span>}
    </>
  );
}

/** A small x that takes one thing off a Step. */
function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="remove" aria-label={label} title={label} onClick={onClick}>
      ×
    </button>
  );
}

/** Step panel: everything a Step can declare. */
export function StepPanel({
  workflow,
  inventory,
  stepId,
  onChange,
  onRenamed,
  onNotice,
}: Props & { stepId: string; onRenamed: (id: string) => void; onNotice?: (notes: string[]) => void }) {
  const step = workflow.steps.find((s) => s.id === stepId);
  // What is typed in a field belongs to the Step it was typed for. Not keyed by Step: a rename moves the selection to
  // the new id, and remounting then would drop focus from the field being typed in.
  const [idEdit, setIdEdit] = useState<{ for: string; text: string } | null>(null);
  const [schemaEdit, setSchemaEdit] = useState<{ for: string; text: string; error: string } | null>(null);
  if (!step) return null;
  const idText = idEdit?.for === step.id ? idEdit.text : step.id;
  const idProblem = form.stepIdProblem(workflow, step.id, idText);
  const schemaText = schemaEdit?.for === step.id ? schemaEdit.text : null;
  const schemaError = schemaEdit?.for === step.id ? schemaEdit.error : "";
  const skills = inventory ? skillOptions(inventory) : [];
  const tools = inventory ? mcpToolOptions(inventory) : [];
  const patch = (p: Partial<typeof step>) => onChange(form.patchStep(workflow, step.id, p));
  const declaredSkills = [
    ...step.skills.required.map((name) => ({ name, kind: "required" as const })),
    ...step.skills.available
      .filter((n) => !step.skills.required.includes(n))
      .map((name) => ({ name, kind: "available" as const })),
  ];
  const hasTools = step.mcpTools.length > 0 || !!step.files || !!step.shell;
  const jsonText =
    schemaText ??
    (step.output.type === "json" ? JSON.stringify(step.output.schema, null, 2) : '{\n  "type": "object"\n}');

  return (
    <fieldset aria-label="Step settings" className="panel-subject">
      <legend>Step {step.id}</legend>
      <p>
        <label>
          Step id{" "}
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
      <p>
        <label>
          Instruction
          <textarea
            className="instruction"
            rows={6}
            value={step.instruction}
            onChange={(e) => patch({ instruction: e.target.value })}
          />
        </label>
      </p>
      <div className="field-group">
        <ModelFields label="Model" value={step.model} onChange={(model) => patch({ model })} />
      </div>
      {workflowWarnings(workflow)
        .filter((w) => w.step === step.id)
        .map((w) => (
          <p key={w.message} role="status" className="step-warning">
            {w.message}
          </p>
        ))}

      <section aria-label="Skills" className="step-resources">
        <h4>Skills</h4>
        {declaredSkills.length === 0 && <p className="none">None. Drag a skill from the Inventory onto the Step.</p>}
        <ul>
          {declaredSkills.map(({ name, kind }) => {
            const known = skills.find((o) => o.name === name);
            return (
              <li key={name} title={known?.description}>
                <span>{name}</span> <small className="tag">{kind === "required" ? "Required" : "Available"}</small>
                {inventory && !known && <strong> (not in the Inventory)</strong>}
                {known?.conflict && <strong> (defined differently in more than one place)</strong>}
                <RemoveButton
                  label={`Remove skill ${name}`}
                  onClick={() => onChange(form.removeSkill(workflow, step.id, name))}
                />
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Tools" className="step-resources">
        <h4>Tools</h4>
        {!hasTools && <p className="none">None. Drag a tool from the Inventory onto the Step.</p>}
        <ul>
          {step.mcpTools.map((t) => (
            <li key={`${t.server}/${t.tool}`}>
              <span>
                {t.server}: {t.tool}
              </span>
              {inventory && !tools.some((o) => o.server === t.server && o.tool === t.tool) && (
                <strong> (not available in the Inventory)</strong>
              )}
              <RemoveButton
                label={`Remove tool ${t.server}: ${t.tool}`}
                onClick={() => onChange(form.toggleMcpTool(workflow, step.id, t, false))}
              />
            </li>
          ))}
          {step.files && (
            <li>
              <span>{step.files.write ? "Files: read & write" : "Files: read"}</span>
              <RemoveButton
                label="Remove tool Files"
                onClick={() => onChange(form.setFiles(workflow, step.id, undefined))}
              />
            </li>
          )}
          {step.shell && (
            <li>
              <span>Shell</span>
              <RemoveButton label="Remove tool Shell" onClick={() => onChange(form.removeShell(workflow, step.id))} />
            </li>
          )}
        </ul>
        <p>
          <button
            type="button"
            aria-pressed={!!step.questions}
            onClick={() => onChange(form.setQuestions(workflow, step.id, !step.questions))}
          >
            Operator Questions
          </button>
          <small>
            Lets this Step ask the Operator and wait for the answer. Each answer costs a Turn, so a Step that asks a lot
            needs a higher or unlimited Turn limit.
          </small>
        </p>
        {step.files && (
          <label>
            File path patterns (one per line)
            <textarea
              className="code"
              rows={3}
              defaultValue={step.files.paths.join("\n")}
              key={step.id}
              onChange={(e) =>
                onChange(
                  form.setFiles(workflow, step.id, {
                    write: step.files!.write,
                    paths: form.parsePaths(e.target.value),
                  }),
                )
              }
            />
          </label>
        )}
      </section>

      <fieldset aria-label="Output">
        <legend>Output</legend>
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
            <option value="text">text</option>
            <option value="json">JSON schema</option>
          </select>
        </label>
        {step.output.type === "json" && (
          <p>
            <label>
              JSON schema
              <textarea
                className="code"
                rows={8}
                aria-invalid={schemaError !== ""}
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
      </fieldset>
      <StepContext workflow={workflow} stepId={step.id} onChange={onChange} onNotice={onNotice} />
    </fieldset>
  );
}

/** Transition panel: Guards. */
export function TransitionPanel({
  workflow,
  from,
  to,
  onChange,
}: Omit<Props, "inventory"> & { from: string; to: string }) {
  const t = workflow.transitions.find((x) => x.from === from && x.to === to);
  if (!t) return null;
  return (
    <fieldset aria-label="Transition settings" className="panel-subject">
      <legend>
        Transition {from} to {to}
      </legend>
      <label>
        <input
          type="checkbox"
          checked={t.guard?.type === "output-schema"}
          onChange={(e) =>
            onChange(form.setGuard(workflow, from, to, e.target.checked ? { type: "output-schema" } : undefined))
          }
        />{" "}
        Guard: Output must match its schema
      </label>
      <label>
        <input
          type="checkbox"
          checked={t.guard?.type === "operator-approval"}
          onChange={(e) =>
            onChange(form.setGuard(workflow, from, to, e.target.checked ? { type: "operator-approval" } : undefined))
          }
        />{" "}
        Guard: Operator approval
      </label>
      <p>{t.guard ? "A Transition carries one Guard." : "No Guard: the Run moves on as soon as the Step completes."}</p>
    </fieldset>
  );
}

/** Workflow panel: the limits every Step gets, and the Run Inputs. */
export function WorkflowPanel({ workflow, onChange }: Props) {
  return (
    <>
      <fieldset aria-label="Step limits">
        <legend>Step limits</legend>
        <p>
          <WholeNumberField
            label="Maximum attempts"
            value={workflow.maxAttempts}
            scope="workflow"
            onChange={(n) => onChange({ ...workflow, maxAttempts: n })}
          />
        </p>
        <p className="field-row">
          <WholeNumberField
            label="Maximum Turns"
            value={workflow.maxTurns}
            scope="workflow"
            onChange={(n) => onChange({ ...workflow, maxTurns: n })}
          />
          <button
            type="button"
            aria-pressed={workflow.maxTurns === "unlimited"}
            onClick={() => onChange(form.setUnlimitedTurns(workflow, workflow.maxTurns !== "unlimited"))}
          >
            Unlimited
          </button>
        </p>
        <small>Each Step gets these for itself.</small>
      </fieldset>
      <fieldset aria-label="Run Inputs">
        <legend>Run Inputs</legend>
        {workflow.inputs.length === 0 && <p>No Run Inputs declared.</p>}
        {workflow.inputs.map((i, k) => (
          <div key={k} role="group" aria-label={`Run Input ${k + 1}`} className="run-input">
            <label>
              Input name{" "}
              <input
                value={i.name}
                onChange={(e) => onChange(form.patchInput(workflow, k, { name: e.target.value }))}
              />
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
            <button type="button" className="quiet" onClick={() => onChange(form.removeInput(workflow, k))}>
              Remove Input {i.name}
            </button>
          </div>
        ))}
        <button type="button" className="add" onClick={() => onChange(form.addInput(workflow))}>
          Add Run Input
        </button>
      </fieldset>
    </>
  );
}
