import { useState, type Dispatch } from "react";
import { ActionBar } from "./action-bar.js";
import { Dock } from "./dock.js";
import { edgeId, withLayout, WorkflowCanvas } from "./editor/canvas.js";
import { EmptyState, RunIllustration } from "./empty-state.js";
import { PerformanceScreen } from "./performance.js";
import type { PendingApproval } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { PinnedApproval } from "./run/pinned-approval.js";
import { RunsMenu, RunWorkflowSwitcher } from "./run/run-menus.js";
import type { RunModeAction, RunModeState } from "./run/run-mode-state.js";
import { RunStep } from "./run/run-step.js";
import { RunSummary } from "./run/run-summary.js";
import { RunTransition } from "./run/run-transition.js";
import { scriptedSkills } from "./run/skill-details.js";
import { StartRun } from "./run/start-run.js";
import { StepPreview } from "./run/step-preview.js";
import { useRunBranch } from "./run/use-run-branch.js";
import { visitCounts } from "./run-model.js";
import { useRun } from "./use-run.js";
import { useRuns, useWorkflows } from "./use-live-data.js";

const DetailsIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
);

/** Run mode: the Workflow's graph, or a Run's, and one panel that follows the selection, as in Builder mode. */
export function RunMode({
  state,
  dispatch,
  approvals,
  openWorkflowId = null,
  openLayout,
}: {
  /** Held by the app, so it survives switching modes. */
  state: RunModeState;
  dispatch: Dispatch<RunModeAction>;
  approvals: PendingApproval[];
  /** The Workflow open in Builder mode. */
  openWorkflowId?: string | null;
  /** Where Builder mode has its Steps, saved or not. Positions have no effect on Runs. */
  openLayout?: Workflow["layout"];
}) {
  const workflows = useWorkflows();
  const runs = useRuns();
  const { workflowId, runId, selection, panelOpen } = state;
  const [performance, setPerformance] = useState(false);
  const { model, run, workflow, unreadable, changedSince, actions, actionError } = useRun(runId);
  const branch = useRunBranch(runId, model.finished !== undefined);
  const entry = workflows.find((w) => w.id === workflowId);
  // The rejection comment being typed, for the Run it is typed on. Held here because a collapsed panel is unmounted.
  const [typed, setTyped] = useState({ runId, comment: "" });

  // With a Run open, the graph is the Workflow the Run used, never the file as it is now.
  const used = runId ? workflow : entry?.workflow;
  const drawn = used && withLayout(used, workflowId === openWorkflowId ? openLayout : undefined);
  const name = (runId ? run?.workflowName : entry?.workflow?.name) ?? workflowId ?? "";
  const selectedStep = used?.steps.find((s) => s.id === selection?.step);

  const openRun = (id: string, of: string, waitingAt?: string) => {
    setPerformance(false);
    dispatch({ type: "open-run", runId: id, workflowId: of, waitingAt });
  };

  const transition = selection?.transition;
  const transitionPanel = used && transition && (
    <RunTransition workflow={used} {...transition} events={runId ? model.events : undefined} />
  );

  // At the top of the panel, or of the Performance page, which hides the panel: a waiting approval is never out of sight.
  const pinned = model.pending && (
    <PinnedApproval
      pending={model.pending}
      actions={actions}
      comment={typed.runId === runId ? typed.comment : ""}
      onComment={(comment) => setTyped({ runId: runId!, comment })}
      error={actionError}
    />
  );

  // One component for each state of the panel.
  const panel = runId ? (
    // Keyed by the Run, so folds and fields don't carry over to another.
    <div key={runId}>
      {!performance && pinned}
      {unreadable && (
        <>
          <p role="note">The Workflow this Run used can't be read back, so its graph is not shown: {unreadable}.</p>
          {/* With no graph there is no empty canvas to click, so the way back to the Run is here. */}
          {selection && (
            <button type="button" className="link" onClick={() => dispatch({ type: "select", selection: null })}>
              Back to the Run
            </button>
          )}
        </>
      )}
      {transitionPanel ? (
        transitionPanel
      ) : selection?.step !== undefined ? (
        <RunStep
          key={selection.step}
          model={model}
          step={selectedStep}
          selection={selection}
          skills={run?.skills}
          unrecorded={run !== undefined && !run.skills}
          onSelect={(next) => dispatch({ type: "select", selection: next })}
        />
      ) : (
        <RunSummary
          name={name}
          run={run}
          model={model}
          branch={branch}
          onSelect={(next) => dispatch({ type: "select", selection: next })}
        />
      )}
    </div>
  ) : transitionPanel ? (
    transitionPanel
  ) : selectedStep ? (
    <StepPreview step={selectedStep} />
  ) : entry?.valid ? (
    <StartRun
      key={entry.id}
      entry={entry}
      values={state.inputs[entry.id] ?? {}}
      onFill={(values) => dispatch({ type: "fill", workflowId: entry.id, values })}
      onStarted={(id) => openRun(id, entry.id)}
    />
  ) : (
    <p>{entry ? `Not runnable: ${entry.problems?.join("; ")}` : "No Workflow chosen"}</p>
  );

  return (
    // The Performance page takes the full width. A typed comment is held here, so it survives the visit.
    <div className={performance ? "dock-layout on-performance" : "dock-layout"}>
      <div className="dock-content">
        <section aria-label="Run view">
          {performance ? (
            <section className="performance-page" aria-label="Performance">
              <h2>Performance</h2>
              {pinned}
              <PerformanceScreen />
            </section>
          ) : drawn ? (
            <WorkflowCanvas
              key={`graph:${runId ?? workflowId}`}
              workflow={drawn}
              readOnly
              stepStatus={
                runId
                  ? Object.fromEntries(
                      drawn.steps.map((s) => [s.id, model.stepStatus[s.id] ?? ("not-started" as const)]),
                    )
                  : undefined
              }
              visitCounts={runId ? visitCounts(model) : undefined}
              // A Run's marker never comes from today's Inventory, only from what the Run recorded.
              scripted={runId ? scriptedSkills(run?.skills ?? {}) : undefined}
              selectedStep={selection?.step}
              selectedTransition={transition && edgeId(transition.from, transition.to)}
              onSelect={(next) => {
                const t = drawn.transitions.find((t) => edgeId(t.from, t.to) === next?.transition);
                dispatch({
                  type: "select",
                  selection: next?.step ? { step: next.step } : t ? { transition: { from: t.from, to: t.to } } : null,
                });
              }}
            />
          ) : (
            !runId && (
              <EmptyState
                illustration={<RunIllustration />}
                title="No Run selected"
                action="Start a Run"
                onAction={() => dispatch({ type: "panel", open: true })}
              />
            )
          )}
          {!performance && changedSince && workflow && (
            <p role="status" className="canvas-note">
              The Workflow file has changed since this Run started. The graph shows the Workflow the Run used.
            </p>
          )}
          <ActionBar
            label="Run mode"
            title={name}
            beside={
              <>
                <RunWorkflowSwitcher
                  workflows={workflows}
                  chosen={workflowId}
                  onChoose={(id) => {
                    setPerformance(false);
                    dispatch({ type: "choose", workflowId: id });
                  }}
                />
                <RunsMenu
                  runs={runs}
                  approvals={approvals}
                  workflowId={workflowId}
                  openRunId={runId}
                  onOpen={(id, of) => openRun(id, of, approvals.find((a) => a.runId === id)?.step)}
                />
              </>
            }
          >
            <button type="button" aria-pressed={performance} onClick={() => setPerformance(!performance)}>
              Performance
            </button>
            {runId && run && (
              <button
                type="button"
                onClick={() => {
                  setPerformance(false);
                  dispatch({ type: "new-run", workflowId: run.workflowId, inputs: run.inputs });
                }}
              >
                New Run
              </button>
            )}
          </ActionBar>
          {runId && (
            <ActionBar key={runId} label="Run actions">
              {model.finished ? (
                !branch.discarded && (
                  <button type="button" className="action-pill" onClick={() => void branch.discard()}>
                    Discard branch
                  </button>
                )
              ) : model.phase === "live" || model.phase === "paused" ? (
                // A paused Run can be cancelled too: a decision can be refused, leaving cancelling as the way out.
                <button type="button" className="action-pill" onClick={() => void actions.cancel()}>
                  Cancel Run
                </button>
              ) : null}
              {/* While an approval waits, the pinned block says why an action was refused. */}
              {actionError && !model.pending && <span role="alert">{actionError}</span>}
            </ActionBar>
          )}
        </section>
      </div>
      <Dock
        bands={[
          {
            id: "details",
            label: "Details",
            icon: DetailsIcon,
            // The open panel has the pinned block; the collapsed edge has only this.
            badge: !panelOpen && model.pending ? 1 : 0,
            badgeLabel: "Approval waiting",
            panel,
          },
        ]}
        openId={panelOpen ? "details" : null}
        // Esc must not close a panel that is hidden.
        onChange={(id) => !performance && dispatch({ type: "panel", open: id !== null })}
      />
    </div>
  );
}
