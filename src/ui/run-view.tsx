import { useState } from "react";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { api, errorMessage } from "./api.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { when } from "./format.js";
import { UnusableModelProfiles } from "./model-profile-refusal.js";
import { ReferenceRunNote } from "./reference-run.js";
import { RunPanel } from "./run-panel.js";
import {
  PROTOTYPE,
  PrototypeSwitcher,
  useTimeline,
  useVariant,
  VariantA,
  VariantB,
  VariantCBar,
} from "./prototype-timeline/variants.js";
import { useRun } from "./use-run.js";
import { VersionBadge } from "./version-badge.js";
import { Notice } from "./notice.js";

const CancelIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M6 6h12v12H6z" />
  </svg>
);

/** Follows one Run and renders it: its graph, and the Run panel beside it. What it is doing comes from `useRun`. */
export function RunView({
  runId,
  openWorkflowId,
  openLayout,
}: {
  runId: string;
  openWorkflowId?: string | null;
  openLayout?: Workflow["layout"];
}) {
  const { model, run, workflow, changedSince, branch, discardBranch, actions, actionError } = useRun(runId);
  const [confirming, setConfirming] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  // Removes the branch and worktree. Telemachus never merges.
  async function discard() {
    setConfirming(false);
    setDiscardError(null);
    await discardBranch().catch((e: unknown) => setDiscardError(errorMessage(e)));
  }
  const branchError = discardError ?? branch.error;
  // The latest click on a Step of the graph: a new object each time, so clicking the same Step again jumps again.
  const [picked, setPicked] = useState<{ step: string; key?: string } | null>(null);
  // PROTOTYPE: see prototype-timeline/variants.tsx.
  const [variant, setVariant] = useVariant();
  const timeline = useTimeline(model);
  const line = PROTOTYPE ? timeline : null;
  const pickVisit = (step: string, key: string) => setPicked({ step, key });
  const { finished, pause, question } = model;
  const pending = pause?.kind === "approval" ? pause : undefined;
  // A subscription limit or a Step out of attempts is resumed; an approval is decided instead.
  const stopped = pause && pause.kind !== "approval" ? pause : undefined;
  const live = !finished && (pending || question || model.phase === "live" || model.phase === "paused");
  // Until the first event arrives nothing is known, so no status is claimed.
  const status = model.phase === "loading" ? "loading…" : model.status;

  // What went wrong or is worth knowing about the Run, shown in the panel.
  const notices = (
    <>
      {changedSince && (
        <p role="status">
          The Workflow file has changed since this Run started. The graph shows the Workflow the Run used.
        </p>
      )}
      {workflow === null && (
        <p>The Workflow this Run used can't be read back from the Workspace, so its graph is not shown.</p>
      )}
      {finished?.error && <Notice level="error">{finished.error}</Notice>}
      {/* An approval or a question says for itself, at the foot of the panel, why the Run waits. */}
      {stopped && !question && (
        <p role="status" className="run-paused-note">
          Paused at {stopped.step}: {stopped.reason}
          {stopped.kind === "limit" && stopped.resetsAt && ` (the limit resets ${when(stopped.resetsAt)})`}
        </p>
      )}
    </>
  );
  const changes = finished && run?.trial && (
    <p>This Run is a Trial of a Measurement. Its changes are kept with the Measurement.</p>
  );
  const branchChanges = finished && !run?.trial && (
    <section aria-label="Run changes">
      {!branch.discarded && !!branch.diff && run?.branch && (
        <p>
          This Run's changes are on branch <code>{run.branch}</code>. Telemachus never merges it: merge it yourself with
          git.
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
      {branchError && <Notice level="error">{branchError}</Notice>}
    </section>
  );

  return (
    <div className="run-with-panel">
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
            askingStep={question?.step}
            waitingLabel={pending ? undefined : "Paused"}
            selectedStep={picked?.step}
            onSelect={(sel) => setPicked(sel?.step ? { step: sel.step } : null)}
          />
        )}
        {/* At the top of the panel, in the page's flow, so that it is in view and never covers the buttons. */}
        {actionError &&
          (actionError.unusable ? (
            <UnusableModelProfiles problems={actionError.unusable} />
          ) : (
            <Notice level="error">{actionError.message}</Notice>
          ))}
        <ActionBar label="Run actions" title={run?.workflowName ?? workflow?.name ?? "Run"}>
          {live && (
            <ActionCircle
              className="cancel"
              label="Cancel Run"
              icon={CancelIcon}
              onClick={() => void actions.cancel()}
            />
          )}
          {/* A subscription limit or a Step out of attempts can be resumed; an approval is decided instead. */}
          {live && !question && stopped && (
            <button type="button" onClick={() => void actions.resume()}>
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
                <span>Discard this Run's branch and worktree? Changes you haven't merged are lost.</span>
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
        {line && variant === "A" && <VariantA line={line} workflow={workflow} onPick={pickVisit} />}
      </section>
      {line && variant === "B" && <VariantB line={line} onPick={pickVisit} />}
      {PROTOTYPE && <PrototypeSwitcher current={variant} onChange={setVariant} />}
      <RunPanel
        model={model}
        picked={picked}
        heading={line && variant === "C" ? (key) => <VariantCBar line={line} sectionKey={key} /> : undefined}
        actions={actions}
        workflow={workflow}
        models={run?.models}
        imageUrl={(image) => api.runs.imageUrl(runId, image)}
      >
        {notices}
        {run?.reference && <ReferenceRunNote run={run} />}
        {changes}
        {branchChanges}
      </RunPanel>
    </div>
  );
}
