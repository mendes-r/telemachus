import { useEffect, useState } from "react";
import type { Inventory, ProviderInfo } from "../../engine/index.js";
import { PROVIDERS, type Workflow } from "../../engine/workflow-schema.js";
import { api, errorMessage } from "../api.js";
import * as form from "./form-state.js";
import { mcpToolOptions, modelOnProviderSwitch, modelWarning, providerOptions, skillOptions } from "./pickers.js";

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

/**
 * The Providers Telemachus supports and their state, loaded when the editor opens and when the window regains focus
 * (so signing in or adding a key elsewhere shows up), and again on `refresh`, which also skips the server's 30 second
 * cache so the answer is never old. Undefined until the first answer.
 */
function useProviders(): { list?: ProviderInfo[]; error?: string; refresh: () => void } {
  const [state, setState] = useState<{ list?: ProviderInfo[]; error?: string }>({});
  const [request, setRequest] = useState({ tick: 0, fresh: false });
  const refresh = () => setRequest((r) => ({ tick: r.tick + 1, fresh: true }));
  const refocus = () => setRequest((r) => ({ tick: r.tick + 1, fresh: false }));
  useEffect(() => {
    let stale = false;
    api.providers.list({ fresh: request.fresh }).then(
      (list) => void (stale || setState({ list })),
      (e) => void (stale || setState((s) => ({ ...s, error: errorMessage(e) }))),
    );
    return () => void (stale = true);
  }, [request]);
  useEffect(() => {
    window.addEventListener("focus", refocus);
    return () => window.removeEventListener("focus", refocus);
  }, []);
  return { ...state, refresh };
}

/** The value of the model select that opens free text, for a model the list doesn't have. */
const OTHER = "\u0000other";

/**
 * A model's Provider and name. A Provider that reports its models gets a select as the main control, with "Other…"
 * opening free text for a model the list doesn't have yet. Without a list (Azure, or the call failed) the name is
 * free text. Switching Provider never leaves another Provider's model name behind.
 */
function ModelFields({
  value,
  onChange,
  label,
}: {
  value: { provider: string; name: string };
  onChange: (v: { provider: (typeof PROVIDERS)[number]; name: string }) => void;
  label: string;
}) {
  const { list, error, refresh } = useProviders();
  const [typing, setTyping] = useState<string>();
  const offer = list?.find((p) => p.id === value.provider);
  const provider = value.provider as (typeof PROVIDERS)[number];
  const models = offer?.models ?? [];
  const warning = modelWarning(list, value.provider, value.name);
  const listed = models.some((m) => m.id === value.name);
  // Free text when there is no list, when "Other…" was chosen for this Provider, or when the name isn't in the list.
  const freeText = models.length === 0 || typing === value.provider || !listed;
  return (
    <>
      <label>
        {label} provider{" "}
        <select
          value={value.provider}
          onChange={(e) => {
            const next = e.target.value as (typeof PROVIDERS)[number];
            setTyping(undefined);
            onChange({ provider: next, name: modelOnProviderSwitch(list, next, value.name) });
          }}
        >
          {providerOptions(list, value.provider).map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
      </label>{" "}
      <button type="button" aria-label={`Reload the list for ${label}`} onClick={refresh}>
        Refresh
      </button>{" "}
      {models.length > 0 && (
        <label>
          {label} choices{" "}
          <select
            value={freeText ? OTHER : value.name}
            onChange={(e) => {
              if (e.target.value === OTHER) setTyping(value.provider);
              else {
                setTyping(undefined);
                onChange({ provider, name: e.target.value });
              }
            }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            <option value={OTHER}>Other…</option>
          </select>
        </label>
      )}
      {freeText && (
        <>
          {" "}
          <label>
            {label} name <input value={value.name} onChange={(e) => onChange({ provider, name: e.target.value })} />
          </label>
        </>
      )}
      {warning && <span role="status"> {warning}</span>}
      {offer?.modelsProblem && <span role="status"> {offer.modelsProblem}</span>}
      {error && <span role="status"> Could not load the Providers: {error}</span>}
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
}: Props & { stepId: string; onRenamed: (id: string) => void }) {
  const step = workflow.steps.find((s) => s.id === stepId);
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
  const skills = inventory ? skillOptions(inventory) : [];
  const tools = inventory ? mcpToolOptions(inventory) : [];
  const patch = (p: Partial<typeof step>) => onChange(form.patchStep(workflow, step.id, p));
  const others = workflow.steps.filter((s) => s.id !== step.id);
  const declaredSkills = [
    ...step.skills.required.map((name) => ({ name, kind: "required" as const })),
    ...step.skills.available
      .filter((n) => !step.skills.required.includes(n))
      .map((name) => ({ name, kind: "available" as const })),
  ];
  const hasTools = step.mcpTools.length > 0 || !!step.files || !!step.shell;
  const unread = others.filter((o) => !step.reads.includes(o.id));
  const jsonText =
    schemaText ??
    (step.output.type === "json" ? JSON.stringify(step.output.schema, null, 2) : '{\n  "type": "object"\n}');

  return (
    <fieldset aria-label="Step settings">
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
          <br />
          <textarea
            rows={4}
            cols={60}
            value={step.instruction}
            onChange={(e) => patch({ instruction: e.target.value })}
          />
        </label>
      </p>
      <p>
        <ModelFields label="Model" value={step.model} onChange={(model) => patch({ model })} />
      </p>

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
          <br />
          <small>
            Lets this Step ask the Operator and wait for the answer. Each answer costs a Turn, so a Step that asks a lot
            needs a higher or unlimited Turn limit.
          </small>
        </p>
        {step.files && (
          <label>
            File path patterns (one per line)
            <textarea
              rows={3}
              cols={40}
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
      </fieldset>

      <section aria-label="Outputs read" className="step-resources">
        <h4>Outputs read by name</h4>
        {step.reads.length === 0 && <p className="none">None.</p>}
        <ul>
          {step.reads.map((r) => (
            <li key={r}>
              <span>{r}</span>
              {!others.some((o) => o.id === r) && <strong> (no such Step)</strong>}
              <RemoveButton
                label={`Stop reading ${r}`}
                onClick={() => onChange(form.toggleRead(workflow, step.id, r, false))}
              />
            </li>
          ))}
        </ul>
        {unread.length > 0 && (
          <select
            aria-label="Read the Output of"
            value=""
            onChange={(e) => e.target.value && onChange(form.toggleRead(workflow, step.id, e.target.value, true))}
          >
            <option value="">+ Read another Step's Output</option>
            {unread.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id}
              </option>
            ))}
          </select>
        )}
      </section>

      <p>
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
        <button
          type="button"
          aria-pressed={step.maxTurns === "unlimited"}
          onClick={() => onChange(form.setUnlimitedTurns(workflow, step.id, step.maxTurns !== "unlimited"))}
        >
          Unlimited
        </button>{" "}
        <label>
          When attempts run out{" "}
          <select value={step.onExhausted} onChange={(e) => patch({ onExhausted: e.target.value as "fail" | "pause" })}>
            <option value="fail">fail the Run</option>
            <option value="pause">pause for the Operator</option>
          </select>
        </label>
      </p>

      <fieldset aria-label="Evals">
        <legend>Evals</legend>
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
      </fieldset>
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
    <fieldset aria-label="Transition settings">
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
      <br />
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

/** Workflow panel: Run Inputs. */
export function WorkflowPanel({ workflow, onChange }: Props) {
  return (
    <fieldset aria-label="Run Inputs">
      <legend>Run Inputs</legend>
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
    </fieldset>
  );
}
