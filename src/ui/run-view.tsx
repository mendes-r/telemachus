import { Fragment, useEffect, useState } from "react";
import type { Measure } from "../engine/index.js";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { api, ApiError, errorMessage } from "./api.js";
import { withLayout, WorkflowCanvas } from "./editor/canvas.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { cost, duration, when } from "./format.js";
import { runDetails, visitLabel } from "./run-model.js";
import { RunPanel } from "./run-panel.js";
import { useRun } from "./use-run.js";
import { VersionBadge } from "./version-badge.js";

/** The diff of a finished Run's branch and the action to discard the branch and worktree. Telemachus never merges. */
function useRunBranch(runId: string, finished: boolean) {
  const [diff, setDiff] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    setDiff(null);
    setDiscarded(false);
    setError(null);
    if (!finished) return;
    api.runs
      .diff(runId)
      .then(setDiff)
      .catch((e) => {
        if (e instanceof ApiError && e.code === "run-discarded") setDiscarded(true);
        else setError(errorMessage(e));
      });
  }, [runId, finished]);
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

/** Under a second, milliseconds: rounded to seconds they would all read as nothing. */
const time = (ms: number) => (ms > 0 && ms < 1000 ? `${Math.round(ms)} ms` : duration(ms));

const row = (label: string, m: Measure) => (
  <tr>
    <th scope="row">{label}</th>
    <td>{m.inputTokens.toLocaleString()}</td>
    <td>{(m.inheritedInputTokens ?? 0).toLocaleString()}</td>
    <td>{m.outputTokens.toLocaleString()}</td>
    <td>{cost(m)}</td>
    <td>{time(m.latencyMs)}</td>
    <td>{m.attempts}</td>
    <td>{m.turns}</td>
    <td>{m.questions}</td>
    <td>{time(m.waitedMs)}</td>
  </tr>
);

const CancelIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M6 6h12v12H6z" />
  </svg>
);

/** Follows one Run and renders it. What the Run is doing comes from `useRun`; this only draws it. */
export function RunView({
  runId,
  openWorkflowId,
  openLayout,
  started = false,
}: {
  runId: string;
  /** The Operator has just started this Run. */
  started?: boolean;
  openWorkflowId?: string | null;
  openLayout?: Workflow["layout"];
}) {
  const { model, run, workflow, changedSince, actions, actionError } = useRun(runId);
  // The Step the details are filtered to, if any.
  const [filterStep, setFilterStep] = useState<string | null>(null);
  // The latest click on a Step of the graph: a new object each time, so clicking the same Step again jumps again.
  const [picked, setPicked] = useState<{ step: string } | null>(null);
  const { finished, paused, pending, question } = model;
  const details = runDetails(model, filterStep);
  const branch = useRunBranch(runId, finished !== undefined);
  // The panel follows a Run that was still going when it was opened, and stays once that Run finishes. `run` is read
  // once, on opening. Without it, a Run that waits on the Operator still needs the panel's controls.
  const showPanel = started || (run ? run.status === "running" || run.status === "paused" : !!(pending || question));
  const live = !finished && (pending || question || model.phase === "live" || model.phase === "paused");
  // Until the first event arrives nothing is known, so no status is claimed.
  const status = model.phase === "loading" ? "loading…" : model.status;

  // What went wrong or is worth knowing about the Run: in the panel when there is one, else under the graph.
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
      {paused && (
        <p role="status" className="run-paused-note">
          Paused at {paused.step}: {paused.reason}
          {paused.resetsAt && ` (the limit resets ${when(paused.resetsAt)})`}
        </p>
      )}
    </>
  );
  const diff = branch.diff !== null && (
    <pre aria-label="Run diff">{branch.diff === "" ? "This Run changed no files." : branch.diff}</pre>
  );
  const changes = finished && (
    <section aria-label="Run changes">
      {showPanel ? (
        <details>
          <summary>Changes</summary>
          {branch.discarded ? <p>Branch discarded.</p> : diff}
        </details>
      ) : (
        <>
          <h3>Changes</h3>
          {branch.discarded ? <p>Branch discarded.</p> : diff}
        </>
      )}
      {branch.error && <p role="alert">{branch.error}</p>}
    </section>
  );

  return (
    <div className="run-with-panel">
      <section aria-label="Run view" className={showPanel ? "run-view watched" : "run-view"}>
        <h2>Run view</h2>
        <p>
          Status:{" "}
          <strong className="run-status" data-status={status}>
            {status}
          </strong>
          {run && (
            <>
              {" "}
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
            inPage={!showPanel}
            selectedStep={filterStep}
            onSelect={(sel) => {
              setFilterStep(sel?.step && sel.step !== filterStep ? sel.step : null);
              if (sel?.step) setPicked({ step: sel.step });
            }}
          />
        )}
        {!showPanel && (
          <div className="run-details">
            {notices}
            {filterStep && <p>Showing details for {filterStep}. Click it again or the empty canvas to show all.</p>}
            {details.questions.length > 0 && (
              <>
                <h3>Operator Questions</h3>
                <ul aria-label="Operator Questions">
                  {details.questions.map((e, i) => (
                    <li key={i}>
                      {e.step}: {e.question} {e.outcome === "answered" ? `Answer: ${e.answer}` : `(${e.outcome})`}{" "}
                      (waited {duration(e.waitedMs)})
                    </li>
                  ))}
                </ul>
              </>
            )}
            {details.approvals.length > 0 && (
              <>
                <h3>Approvals</h3>
                <ul aria-label="Approvals">
                  {details.approvals.map((e, i) => (
                    <li key={i}>
                      {e.step}: {e.decision}
                      {e.comment ? ` ("${e.comment}")` : ""}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {details.failedAttempts.length > 0 && (
              <>
                <h3>Failed attempts</h3>
                <ul aria-label="Failed attempts">
                  {details.failedAttempts.map((e, i) => (
                    <li key={i}>
                      {e.step}: attempt {e.attempt} of {e.maxAttempts} failed: {e.errors.join("; ")}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {details.visits.length > 0 && (
              <>
                <h3>Steps</h3>
                <ol aria-label="Steps">
                  {details.visits.map((st, i) => (
                    <li key={i} aria-current={st.state === "active" ? "step" : undefined}>
                      {visitLabel(st)}: {st.state}
                      {st.state === "active" && st.turn !== undefined && `, Turn ${st.turn}`}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {details.activity && (
              <>
                <h3>Model activity</h3>
                <pre aria-label="Model activity">{details.activity}</pre>
              </>
            )}
            {details.measured.length > 0 && (
              <>
                <h3>Measurements</h3>
                <div className="run-table">
                  <table aria-label="Measurements">
                    <thead>
                      <tr>
                        <th>Step</th>
                        <th>Input tokens</th>
                        <th>Inherited input</th>
                        <th>Output tokens</th>
                        <th>Cost</th>
                        <th>Latency</th>
                        <th>Attempts</th>
                        <th>Turns</th>
                        <th>Questions</th>
                        <th>Waited</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.measured.map((e, i) => (
                        <Fragment key={i}>{row(e.step, e.measure)}</Fragment>
                      ))}
                      {!filterStep && row("Run total", details.total)}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {details.skillsLoaded.length > 0 && (
              <>
                <h3>Skills loaded</h3>
                <ul aria-label="Skills loaded">
                  {details.skillsLoaded.map((e, i) => (
                    <li key={i}>
                      {e.step}: {e.skill} ({e.how})
                    </li>
                  ))}
                </ul>
              </>
            )}
            {details.visits
              .filter((v) => v.output !== undefined)
              .map((v, i) => (
                <div key={i}>
                  <h3>Output of {visitLabel(v)}</h3>
                  <pre aria-label={`Output of ${visitLabel(v)}`}>{v.output}</pre>
                </div>
              ))}
            {changes}
          </div>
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
          {live && !pending && !question && paused?.resumable && (
            <button type="button" onClick={() => void actions.resume()}>
              Resume
            </button>
          )}
          {finished &&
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
                <span>Discard this Run's branch and worktree?</span>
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
          {actionError && (
            <span className="status-pill" role="alert">
              {actionError}
            </span>
          )}
        </ActionBar>
      </section>
      {showPanel && (
        <RunPanel model={model} picked={picked} actions={actions}>
          {notices}
          {changes}
        </RunPanel>
      )}
    </div>
  );
}
