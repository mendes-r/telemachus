import { useEffect, useState } from "react";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { api, ApiError, errorMessage } from "./api.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { when } from "./format.js";
import { useMakeBenchmarkCase } from "./make-benchmark-case.js";
import { UnusableModelProfiles } from "./model-profile-refusal.js";
import { RunPanel } from "./run-panel.js";
import { useRun } from "./use-run.js";
import { VersionBadge } from "./version-badge.js";

/** The diff of a finished Run's branch and the action to discard the branch and worktree. Telemachus never merges. */
function useRunBranch(runId: string, hasBranch: boolean) {
  const [diff, setDiff] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    setDiff(null);
    setDiscarded(false);
    setError(null);
    if (!hasBranch) return;
    api.runs
      .diff(runId)
      .then(setDiff)
      .catch((e) => {
        if (e instanceof ApiError && e.code === "run-discarded") setDiscarded(true);
        else setError(errorMessage(e));
      });
  }, [runId, hasBranch]);
  async function discard() {
    setConfirming(false);
    try {
      await api.runs.discard(runId);
      setDiscarded(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return { diff, discarded, error, discard, confirming, setConfirming };
}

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
  const { model, run, workflow, changedSince, actions, actionError } = useRun(runId);
  // The latest click on a Step of the graph: a new object each time, so clicking the same Step again jumps again.
  const [picked, setPicked] = useState<{ step: string } | null>(null);
  const { finished, pause, question } = model;
  const pending = pause?.kind === "approval" ? pause : undefined;
  // A subscription limit or a Step out of attempts is resumed; an approval is decided instead.
  const stopped = pause && pause.kind !== "approval" ? pause : undefined;
  // A Trial has no branch of the Workspace. Until the record is read, it isn't known whether this is one.
  const branch = useRunBranch(runId, finished !== undefined && run !== undefined && !run.trial);
  const makeCase = useMakeBenchmarkCase(runId, run?.workflowId);
  // A Trial's Case already exists, and a Run that started from no commit can't give one.
  const canMakeCase = !!run?.baseCommit && !run.trial;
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
      {finished?.error && <p role="alert">{finished.error}</p>}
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
    <p>This Run is a Trial of a Benchmark Run. Its changes are kept with the Benchmark Run.</p>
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
          {branch.diff !== null && (
            <pre aria-label="Run diff">{branch.diff === "" ? "This Run changed no files." : branch.diff}</pre>
          )}
        </details>
      )}
      {branch.error && <p role="alert">{branch.error}</p>}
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
            (branch.confirming ? (
              <div
                className="delete-confirm"
                role="group"
                aria-label="Confirm discard"
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  branch.setConfirming(false);
                }}
              >
                <span>Discard this Run's branch and worktree? Changes you haven't merged are lost.</span>
                <button type="button" className="danger" onClick={() => void branch.discard()}>
                  Discard
                </button>
                <button type="button" autoFocus onClick={() => branch.setConfirming(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => branch.setConfirming(true)}>
                Discard branch
              </button>
            ))}
          {canMakeCase && makeCase.button}
          {actionError && !actionError.unusable && (
            <span className="status-pill" role="alert">
              {actionError.message}
            </span>
          )}
        </ActionBar>
        {canMakeCase && makeCase.popup}
        {actionError?.unusable && (
          <div className="start-popup">
            <UnusableModelProfiles problems={actionError.unusable} />
          </div>
        )}
      </section>
      <RunPanel model={model} picked={picked} actions={actions} workflow={workflow} models={run?.models}>
        {notices}
        {changes}
        {branchChanges}
      </RunPanel>
    </div>
  );
}
