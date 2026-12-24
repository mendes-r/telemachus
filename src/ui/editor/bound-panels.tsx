import type { Workflow } from "../../engine/workflow-schema.js";
import { Section } from "./output-fields.js";
import { useModelProfiles } from "../use-live-data.js";
import {
  addStepToBound,
  boundOf,
  deleteBound,
  joinableBounds,
  joinableSteps,
  removeStepFromBound,
  renameBound,
  setBoundKeepsContext,
  shareContext,
  shareContextProblem,
} from "./context-bounds.js";
import { setKeepsContext } from "./form-state.js";

type Props = { workflow: Workflow; onChange: (next: Workflow) => void };

/** **Share context** for the Steps selected, disabled with the reason when they can't share one. */
export function ShareContext({ workflow, steps, onChange }: Props & { steps: string[] }) {
  const profiles = useModelProfiles();
  const problem = shareContextProblem(workflow, steps, profiles);
  return (
    <p>
      <button
        type="button"
        disabled={problem !== null}
        onClick={() => onChange(shareContext(workflow, steps, profiles))}
      >
        Share context
      </button>{" "}
      {problem && <span className="share-context-reason">{problem}</span>}
    </p>
  );
}

/** What the Outline shows when more than one Step is selected. */
export function StepsPanel({ workflow, steps, onChange }: Props & { steps: string[] }) {
  return (
    <fieldset aria-label="Selected Steps" className="panel-subject">
      <legend>{steps.length} Steps selected</legend>
      <p>{steps.join(", ")}</p>
      <ShareContext workflow={workflow} steps={steps} onChange={onChange} />
    </fieldset>
  );
}

/** The switch for a Kept Context, on a Step or on a Context Bound. */
function KeepContext({ on, onSwitch, children }: { on: boolean; onSwitch: (on: boolean) => void; children: string }) {
  return (
    <p>
      <button type="button" aria-pressed={on} onClick={() => onSwitch(!on)}>
        Keep context between Visits
      </button>
      <small>{children}</small>
    </p>
  );
}

/** A Step's Context Bound, if it is in one, and the way to put it in one or take it out. */
export function StepContext({
  workflow,
  stepId,
  onChange,
  onNotice,
}: Props & { stepId: string; onNotice?: (notes: string[]) => void }) {
  const bound = boundOf(workflow, stepId);
  const profiles = useModelProfiles();
  return (
    <Section name="Context">
      {bound ? (
        <p>
          In Context Bound <strong>{bound.name || bound.id}</strong>, with{" "}
          {bound.steps.filter((s) => s !== stepId).join(", ")}. The bound decides whether its context is kept between
          Visits.{" "}
          <button
            type="button"
            onClick={() => {
              const edited = removeStepFromBound(workflow, stepId);
              onChange(edited.workflow);
              onNotice?.(edited.notes);
            }}
          >
            Remove from Context Bound
          </button>
        </p>
      ) : (
        <>
          <KeepContext
            on={!!workflow.steps.find((s) => s.id === stepId)?.keepsContext}
            onSwitch={(on) => onChange(setKeepsContext(workflow, stepId, on))}
          >
            When a loop leads back here, this Step continues from its earlier Visits. No other Step sees them.
          </KeepContext>
          {joinableBounds(workflow, stepId, profiles).length === 0 && (
            <p className="none">
              To share a context, Shift-click this Step and one joined to it, then choose Share context.
            </p>
          )}
          {joinableBounds(workflow, stepId, profiles).map((b) => (
            <p key={b.id}>
              <button
                type="button"
                aria-label={`Add to Context Bound ${b.name || b.id}`}
                onClick={() => onChange(addStepToBound(workflow, b.id, stepId, profiles))}
              >
                Add to Context Bound
              </button>{" "}
              <strong>{b.name || b.id}</strong>
            </p>
          ))}
        </>
      )}
    </Section>
  );
}

/** The selected Context Bound: its optional name, its Steps, and deleting it. */
export function BoundPanel({ workflow, boundId, onChange }: Props & { boundId: string }) {
  const profiles = useModelProfiles();
  const bound = workflow.contextBounds?.find((b) => b.id === boundId);
  if (!bound) return null;
  const joinable = joinableSteps(workflow, boundId, profiles);
  return (
    <fieldset aria-label="Context Bound settings" className="panel-subject">
      <legend>Context Bound {bound.name || bound.id}</legend>
      <p>
        <label>
          Bound name{" "}
          <input value={bound.name ?? ""} onChange={(e) => onChange(renameBound(workflow, boundId, e.target.value))} />
        </label>
      </p>
      <p>Steps: {bound.steps.join(", ")}</p>
      <KeepContext on={!!bound.keepsContext} onSwitch={(on) => onChange(setBoundKeepsContext(workflow, boundId, on))}>
        When a loop leads back here from outside, these Steps continue the context they share.
      </KeepContext>
      {joinable.length > 0 ? (
        <p>
          <label>
            Add Step{" "}
            <select value="" onChange={(e) => onChange(addStepToBound(workflow, boundId, e.target.value, profiles))}>
              <option value="">Choose a Step</option>
              {joinable.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
        </p>
      ) : (
        <p>To add a Step, first join it to one of these by a Transition.</p>
      )}
      <p>
        <button type="button" onClick={() => onChange(deleteBound(workflow, boundId))}>
          Delete Context Bound
        </button>
      </p>
    </fieldset>
  );
}
