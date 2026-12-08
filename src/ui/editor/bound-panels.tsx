import type { Workflow } from "../../engine/workflow-schema.js";
import {
  boundOf,
  deleteBound,
  removeStepFromBound,
  renameBound,
  shareContext,
  shareContextProblem,
} from "./context-bounds.js";

type Props = { workflow: Workflow; onChange: (next: Workflow) => void };

/** **Share context** for the Steps selected, disabled with the reason when they can't share one. */
export function ShareContext({ workflow, steps, onChange }: Props & { steps: string[] }) {
  const problem = shareContextProblem(workflow, steps);
  return (
    <p>
      <button type="button" disabled={problem !== null} onClick={() => onChange(shareContext(workflow, steps))}>
        Share context
      </button>{" "}
      {problem && <span className="share-context-reason">{problem}</span>}
    </p>
  );
}

/** What the Details panel shows when more than one Step is selected. */
export function StepsPanel({ workflow, steps, onChange }: Props & { steps: string[] }) {
  return (
    <fieldset aria-label="Selected Steps">
      <legend>{steps.length} Steps selected</legend>
      <p>{steps.join(", ")}</p>
      <ShareContext workflow={workflow} steps={steps} onChange={onChange} />
    </fieldset>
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
  return (
    <fieldset aria-label="Context">
      <legend>Context</legend>
      {bound ? (
        <p>
          In Context Bound <strong>{bound.name || bound.id}</strong>, with{" "}
          {bound.steps.filter((s) => s !== stepId).join(", ")}.{" "}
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
        <p>Not in a Context Bound. Select two or more joined Steps on the canvas to share a context.</p>
      )}
    </fieldset>
  );
}

/** The selected Context Bound: its optional name, its Steps, and deleting it. */
export function BoundPanel({ workflow, boundId, onChange }: Props & { boundId: string }) {
  const bound = workflow.contextBounds?.find((b) => b.id === boundId);
  if (!bound) return null;
  return (
    <fieldset aria-label="Context Bound settings">
      <legend>Context Bound {bound.name || bound.id}</legend>
      <p>
        <label>
          Bound name{" "}
          <input value={bound.name ?? ""} onChange={(e) => onChange(renameBound(workflow, boundId, e.target.value))} />
        </label>
      </p>
      <p>Steps: {bound.steps.join(", ")}</p>
      <p>
        <button type="button" onClick={() => onChange(deleteBound(workflow, boundId))}>
          Delete Context Bound
        </button>
      </p>
    </fieldset>
  );
}
