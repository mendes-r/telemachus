import { useState } from "react";
import { api } from "./api.js";
import { when } from "./format.js";
import { UnusableModelProfiles } from "./model-profile-refusal.js";
import { Notice } from "./notice.js";
import { ReferenceRunNote } from "./reference-run.js";
import { RunFigures } from "./run-figures.js";
import { waitingOn } from "./run-model.js";
import { RunPanel, type PickedStep } from "./run-panel.js";
import { RunTimeline } from "./run-timeline.js";
import { useRun } from "./use-run.js";

type Tab = "steps" | "figures";
const TABS: [Tab, string][] = [
  ["steps", "Steps"],
  ["figures", "Figures"],
];

/** What the Run panel says after the Steps: what is worth knowing about the Run, and what it changed. */
function RunNotes({ run: { model, run, workflow, changedSince, branch } }: { run: ReturnType<typeof useRun> }) {
  const { finished, pause, question } = model;
  // A subscription limit or a Step out of attempts is resumed; an approval is decided instead.
  const stopped = pause && pause.kind !== "approval" ? pause : undefined;
  return (
    <>
      {changedSince && (
        <p role="status">
          The Workflow file has changed since this Run started. The graph shows the Workflow the Run used.
        </p>
      )}
      {workflow === null && (
        <p>The Workflow this Run used can't be read back from the Workspace, so its graph is not shown.</p>
      )}
      {/* An approval or a question says for itself, at the foot of the panel, why the Run waits. */}
      {stopped && !question && (
        <p role="status" className="run-paused-note">
          Paused at {stopped.step}: {stopped.reason}
          {stopped.kind === "limit" && stopped.resetsAt && ` (the limit resets ${when(stopped.resetsAt)})`}
        </p>
      )}
      {run?.reference && <ReferenceRunNote run={run} />}
      {finished && run?.trial && (
        <p>This Run is a Trial of a Measurement. Its changes are kept with the Measurement.</p>
      )}
      {finished && !run?.trial && (
        <section aria-label="Run changes">
          {!branch.discarded && !!branch.diff && run?.branch && (
            <p>
              This Run's changes are on branch <code>{run.branch}</code>. Telemachus never merges it: merge it yourself
              with git.
            </p>
          )}
          {branch.discarded ? (
            <p>Branch discarded.</p>
          ) : (
            <details>
              <summary>Changes</summary>
              {branch.diff !== undefined && (
                <pre aria-label="Run diff">{branch.diff === "" ? "This Run changed no files." : branch.diff}</pre>
              )}
            </details>
          )}
          {branch.error && <Notice level="error">{branch.error}</Notice>}
        </section>
      )}
    </>
  );
}

/**
 * Run mode's Run details band: everything about the open Run in one place. Its timeline, and beside it either the Run
 * panel or the figures. What is picked, here or on the graph, is shown in whichever of the two is in view.
 */
export function RunDetails({
  runId,
  picked,
  onPick,
}: {
  runId: string;
  /** The latest Step or visit picked: a new object each time, so the same one jumps again. */
  picked: PickedStep | null;
  onPick: (picked: PickedStep) => void;
}) {
  const followed = useRun(runId);
  const { model, run, workflow, actions, actionError } = followed;
  const [tab, setTab] = useState<Tab>("steps");
  // What waits on the Operator is in the Run panel. Adjusted while rendering, as for any state that follows a prop.
  const waiting = waitingOn(model);
  const [seen, setSeen] = useState(waiting);
  if (waiting !== seen) {
    setSeen(waiting);
    if (waiting) setTab("steps");
  }
  return (
    <div
      className="run-details"
      // Esc closes a band, and would take an answer that is being written with it.
      onKeyDown={(e) => e.key === "Escape" && e.target instanceof HTMLTextAreaElement && e.stopPropagation()}
    >
      <RunTimeline model={model} onPick={onPick} />
      <div className="run-details-side">
        <div className="run-details-tabs" role="group" aria-label="Show">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {/* Both stay rendered, so that an answer half written is still there after a look at the figures. */}
        <div className="run-details-tab" hidden={tab !== "steps"}>
          <RunPanel
            model={model}
            picked={picked}
            shown={tab === "steps"}
            actions={actions}
            workflow={workflow}
            models={run?.models}
            imageUrl={(image) => api.runs.imageUrl(runId, image)}
          >
            <RunNotes run={followed} />
          </RunPanel>
        </div>
        <div className="run-details-tab" hidden={tab !== "figures"}>
          <RunFigures model={model} run={run} picked={picked} shown={tab === "figures"} />
        </div>
      </div>
      {actionError &&
        (actionError.unusable ? (
          <UnusableModelProfiles problems={actionError.unusable} />
        ) : (
          <Notice level="error">{actionError.message}</Notice>
        ))}
    </div>
  );
}
