import { useState } from "react";
import type { Inventory } from "../../engine/index.js";
import {
  decidesBy,
  decidingField,
  decidingValues,
  fieldNames,
  handsOnIgnored,
  transitionsFrom,
} from "../../engine/output-fields.js";
import { stepIdProblem, transitionWarnings, workflowWarnings, type WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import { StepContext } from "./bound-panels.js";
import * as form from "./form-state.js";
import { useModelProfiles } from "../use-live-data.js";
import { edgeId } from "./geometry.js";
import { parallelMarks } from "./parallel-marks.js";
import { ModelProfileSelect } from "../model-profile-select.js";
import { NextStepSection, OutputSection } from "./output-fields.js";
import { mcpToolOptions, skillOptions } from "./pickers.js";
import { Notice } from "../notice.js";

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
      {invalid && <Notice level="error">Enter a whole number, 1 or more.</Notice>}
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
  problems = [],
}: Props & {
  stepId: string;
  onRenamed: (id: string) => void;
  onNotice?: (notes: string[]) => void;
  /** The draft's problems, as validation last reported them: those of this Step's Output Fields show on their rows. */
  problems?: readonly WorkflowProblem[];
}) {
  const step = workflow.steps.find((s) => s.id === stepId);
  // What is typed in a field belongs to the Step it was typed for. Not keyed by Step: a rename moves the selection to
  // the new id, and remounting then would drop focus from the field being typed in.
  const [idEdit, setIdEdit] = useState<{ for: string; text: string } | null>(null);
  const profiles = useModelProfiles();
  if (!step) return null;
  const idText = idEdit?.for === step.id ? idEdit.text : step.id;
  const idProblem = stepIdProblem(workflow, step.id, idText);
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

  return (
    <fieldset aria-label="Step settings" className="panel-subject">
      <legend>Step {step.id}</legend>
      <p>
        <label>
          Step name{" "}
          <input
            value={idText}
            aria-invalid={idProblem !== null}
            onChange={(e) => {
              const text = e.target.value;
              setIdEdit({ for: step.id, text });
              if (stepIdProblem(workflow, step.id, text) !== null || text === step.id) return;
              onChange(form.renameStep(workflow, step.id, text));
              onRenamed(text);
            }}
            onBlur={() => setIdEdit(null)}
          />
        </label>
      </p>
      {idProblem && <Notice level="error">{idProblem}</Notice>}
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
        <ModelProfileSelect label="Model Profile" value={step.model} onChange={(model) => patch({ model })} />
      </div>
      {workflowWarnings(workflow, profiles)
        .filter((w) => w.step === step.id)
        .map((w) => (
          <Notice key={w.message} level="warning" className="step-warning">
            {w.message}
          </Notice>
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
          <small>Lets this Step ask the Operator. Each answer costs a Turn.</small>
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

      <OutputSection
        key={`output:${step.id}`}
        workflow={workflow}
        stepId={step.id}
        onChange={onChange}
        onNotice={onNotice}
        problems={problems.filter((p) => p.step === step.id && p.field !== undefined)}
      />
      <NextStepSection workflow={workflow} stepId={step.id} onChange={onChange} />
      <StepContext workflow={workflow} stepId={step.id} onChange={onChange} onNotice={onNotice} />
    </fieldset>
  );
}

/** Transition panel: which way the Run goes, what must happen first, and what is handed on. */
export function TransitionPanel({
  workflow,
  from,
  to,
  onChange,
}: Omit<Props, "inventory"> & { from: string; to: string }) {
  const t = workflow.transitions.find((x) => x.from === from && x.to === to);
  const source = workflow.steps.find((s) => s.id === from);
  if (!t) return null;
  const out = transitionsFrom(workflow, from);
  const severalWaysOut = out.length > 1;
  const all = severalWaysOut && source?.decidedBy === undefined;
  const together = parallelMarks(workflow).together.has(edgeId(from, to));
  const field = source && decidingField(source);
  const fields = source?.output.fields ?? [];
  const names = fieldNames(source).join(", ");
  const ignored = handsOnIgnored(workflow, from, to);
  const nothing = transitionWarnings(workflow).find((w) => w.from === from && w.to === to);
  return (
    <fieldset aria-label="Transition settings" className="panel-subject">
      <legend>
        Transition {from} to {to}
      </legend>
      <section aria-label="Taken when" className="step-resources">
        <h4>Taken when</h4>
        {!severalWaysOut ? (
          <p className="none">Always, once {from} finishes.</p>
        ) : all ? (
          <p className="none">
            Always, with every other Transition out of {from}. Each starts a Parallel Path. To have a field decide,
            click the Step {from} and set up Next Step.
          </p>
        ) : !field ? (
          <p className="none">
            Nothing that can decide is chosen. Click the Step {from} and set up Next Step to choose between its{" "}
            {out.length} Transitions.
          </p>
        ) : (
          <>
            <p className="none">
              {field.name} {decidesBy(field)}
            </p>
            {decidingValues(field).map((value) => {
              const others = out.filter((x) => x.to !== to && x.when?.includes(value)).map((x) => x.to);
              const ticked = !!t.when?.includes(value);
              return (
                <label key={value} className="field-required">
                  <input
                    type="checkbox"
                    checked={ticked}
                    onChange={(e) => onChange(form.setRoute(workflow, from, value, to, e.target.checked))}
                  />{" "}
                  {value}
                  {others.length > 0 && (
                    <small>
                      {" "}
                      ({ticked && "also "}goes to {others.join(", ")})
                    </small>
                  )}
                </label>
              );
            })}
          </>
        )}
      </section>
      <section aria-label="Before it is taken" className="step-resources">
        <h4>Before it is taken</h4>
        <label className="field-required">
          <input
            type="checkbox"
            checked={!!t.guard}
            onChange={(e) =>
              onChange(form.setGuard(workflow, from, to, e.target.checked ? { type: "operator-approval" } : undefined))
            }
          />{" "}
          Operator approval
        </label>
        {t.guard && (
          <p className="none">
            If rejected, {from} runs again{severalWaysOut && !all ? " and may go another way" : ""}.
            {together && " The approval covers every Transition taken with this one: none is taken before it."}
          </p>
        )}
      </section>
      <section aria-label="Handed on" className="step-resources">
        <h4>Handed on</h4>
        {fields.length === 0 ? (
          <p className="none">
            {to} receives whatever {from} writes, as free text.
          </p>
        ) : ignored ? (
          <p className="none">
            {to} receives all of these fields: {names}.{" "}
            {ignored === "one-transition"
              ? `There is nothing to choose while ${from} has only one Transition.`
              : `There is nothing to choose because both Steps are in one Context Bound.`}
          </p>
        ) : (
          <>
            <p className="none">{to} receives</p>
            {fields.map((f) => (
              <label key={f.name} className="field-required">
                <input
                  type="checkbox"
                  checked={t.handsOn?.includes(f.name) ?? true}
                  onChange={(e) => onChange(form.setHandedOn(workflow, from, to, f.name, e.target.checked))}
                />{" "}
                {f.name}
              </label>
            ))}
          </>
        )}
        {nothing && <p className="handed-on-nothing">{nothing.message}</p>}
      </section>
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
          <small>A Step that fails its checks this many times in a row pauses the Run.</small>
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
        <small>
          A Step with no Output after this many Turns fails the Run. Both limits apply to each Step separately.
        </small>
      </fieldset>
      <fieldset aria-label="Run Inputs">
        <legend>Run Inputs</legend>
        {workflow.inputs.length === 0 && <p>None. Add one for each value the Operator gives to start a Run.</p>}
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
                <option value="string">Text</option>
                <option value="number">Number</option>
                <option value="boolean">Yes/no</option>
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
