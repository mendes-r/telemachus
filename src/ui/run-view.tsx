import { useEffect, useState } from "react";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { errorMessage } from "./api.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { UnusableModelProfiles } from "./model-profile-refusal.js";
import { resumable } from "./run-model.js";
import type { PickedStep } from "./run-panel.js";
import { useRun } from "./use-run.js";
import { VersionBadge } from "./version-badge.js";
import { Notice } from "./notice.js";

const CancelIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M6 6h12v12H6z" />
  </svg>
);

/**
 * Follows one Run and draws its graph, with what can be done to the Run. The rest is in the Run details band. What it is
 * doing comes from `useRun`.
 */
export function RunView({
  runId,
  openWorkflowId,
  openLayout,
  picked,
  onPick,
  onWaiting,
}: {
  runId: string;
  openWorkflowId?: string | null;
  openLayout?: Workflow["layout"];
  /** The latest Step or visit picked, here or on the timeline: a new object each time, so the same one jumps again. */
  picked: PickedStep | null;
  onPick: (picked: PickedStep | null) => void;
  /** Told what the Run waits on the Operator for, by key, each time that changes. Keep it the same between renders. */
  onWaiting: (waiting: string[]) => void;
}) {
  const { model, run, workflow, branch, discardBranch, actions, actionError } = useRun(runId);
  const [confirming, setConfirming] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  // Removes the Run's branches and worktrees. Telemachus never merges the Run's branch.
  async function discard() {
    setConfirming(false);
    setDiscardError(null);
    await discardBranch().catch((e: unknown) => setDiscardError(errorMessage(e)));
  }
  const { finished, waits, decided } = model;
  // A subscription limit or a Step out of attempts is resumed here, unless others may wait beside it: then in the panel.
  const stopped = waits.flatMap((w) => resumable(w) ?? []).find((w) => !w.inPath);
  const live = model.phase === "live" || model.phase === "paused";
  const waiting = JSON.stringify(waits.map((w) => w.key));
  useEffect(() => onWaiting(JSON.parse(waiting) as string[]), [waiting, onWaiting]);
  // Until the first event arrives nothing is known, so no status is claimed.
  const status = model.phase === "loading" ? "loading…" : model.status;

  return (
    <section aria-label="Run view" className="run-view">
      <h2>Run view</h2>
      <p>
        Status:{" "}
        <strong className="run-status" data-status={status}>
          {status}
        </strong>
        {run?.trial && " · Trial"}
        {run && (run.draft || run.workflowVersion) && (
          <>
            {" · "}
            <VersionBadge run={run} />
          </>
        )}
      </p>
      {workflow && (
        <WorkflowCanvas
          workflow={withLayout(workflow, run?.workflowId === openWorkflowId ? openLayout : undefined)}
          readOnly
          stepStatus={Object.fromEntries(
            workflow.steps.map((st) => [st.id, model.stepStatus[st.id] ?? ("not-started" as const)]),
          )}
          askingSteps={waits.flatMap((w) => (w.kind === "question" ? [w.step] : []))}
          waitingLabels={{
            ...Object.fromEntries(decided.map((d) => [d.step, "Decided, not yet applied"])),
            ...Object.fromEntries(waits.flatMap((w) => (resumable(w) ? [[w.step, "Paused"]] : []))),
          }}
          selectedStep={picked?.step}
          onSelect={(sel) => onPick(sel?.step ? { step: sel.step } : null)}
        />
      )}
      {/* At the top of the panel, in the page's flow, so that it is in view and never covers the buttons. */}
      {actionError &&
        (actionError.unusable ? (
          <UnusableModelProfiles problems={actionError.unusable} />
        ) : (
          <Notice level="error">{actionError.message}</Notice>
        ))}
      {finished?.error && <Notice level="error">{finished.error}</Notice>}
      {discardError && <Notice level="error">{discardError}</Notice>}
      <ActionBar label="Run actions" title={run?.workflowName ?? workflow?.name ?? "Run"}>
        {live && (
          <ActionCircle className="cancel" label="Cancel Run" icon={CancelIcon} onClick={() => void actions.cancel()} />
        )}
        {stopped && (
          <button type="button" onClick={() => void actions.resume(stopped.step)}>
            Resume
          </button>
        )}
        {finished &&
          !run?.trial &&
          !branch.discarded &&
          (confirming ? (
            <div
              className="delete-confirm"
              role="group"
              aria-label="Confirm discard"
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.preventDefault();
                setConfirming(false);
              }}
            >
              <span>
                {branch.paths
                  ? "Discard this Run's branch and worktree, and those of its Parallel Paths?"
                  : "Discard this Run's branch and worktree?"}{" "}
                Changes you haven't merged are lost.
              </span>
              <button type="button" className="danger" onClick={() => void discard()}>
                Discard
              </button>
              <button type="button" autoFocus onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)}>
              Discard branch
            </button>
          ))}
      </ActionBar>
    </section>
  );
}
