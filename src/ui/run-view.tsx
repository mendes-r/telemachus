import { Fragment, useEffect, useState } from "react";
import type { Measure } from "../engine/index.js";
import { ActionBar } from "./action-bar.js";
import { api, ApiError, errorMessage } from "./api.js";
import { withLayout, WorkflowCanvas } from "./editor/canvas.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { usd } from "./format.js";
import { runDetails, type ToolCall } from "./run-model.js";
import { useRun, type RunActions } from "./use-run.js";
import { VersionBadge } from "./version-badge.js";

/** The diff of a finished Run's branch and the action to discard the branch and worktree. Telemachus never merges. */
function useRunBranch(runId: string, finished: boolean) {
  const [diff, setDiff] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    try {
      await api.runs.discard(runId);
      setDiscarded(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return { diff, discarded, error, discard };
}

/** The action bar's comment field with Approve and Reject pills, for the Step Output a paused Run waits on. */
function ApprovalControls({ actions }: { actions: RunActions }) {
  const [comment, setComment] = useState("");
  return (
    <>
      <input
        type="text"
        aria-label="Comment (required to reject)"
        placeholder="Comment (required to reject)"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <button
        type="button"
        className="action-pill"
        onClick={() => void actions.approve().then((ok) => ok && setComment(""))}
      >
        Approve
      </button>
      <button
        type="button"
        className="action-pill"
        onClick={() => void actions.reject(comment).then((ok) => ok && setComment(""))}
        disabled={comment.trim() === ""}
      >
        Reject
      </button>
    </>
  );
}

const row = (label: string, m: Measure) => (
  <tr>
    <th scope="row">{label}</th>
    <td>{m.inputTokens}</td>
    <td>{m.outputTokens}</td>
    <td>{usd(m.costUsd)}</td>
    <td>{m.latencyMs} ms</td>
    <td>{m.attempts}</td>
  </tr>
);

const label = (v: { id: string; visit: number }) => (v.visit > 1 ? `${v.id} (visit ${v.visit})` : v.id);

/** A block of a Tool call. It scrolls past a few lines, and takes focus so the keyboard can scroll it. */
const block = (caption: string, of: string, text: string) => (
  <>
    <small>{caption}</small>
    <pre aria-label={`${caption} of ${of}`} tabIndex={0}>
      {text}
    </pre>
  </>
);

function ToolCallItem({ call }: { call: ToolCall }) {
  const name = call.script ? `${call.script.skill}/${call.script.name}` : call.tool;
  return (
    <li className={call.refused ? "refused" : undefined}>
      <p>
        {call.step}: <code>{call.tool}</code>
        {call.script && (
          <>
            {" "}
            skill <code>{call.script.skill}</code>, script <code>{call.script.name}</code>
          </>
        )}
        {call.refused && <strong className="status-failed"> Refused</strong>}
        {call.exit && <span> {call.exit}</span>}
      </p>
      {block("Arguments", name, JSON.stringify(call.args, null, 2) ?? "")}
      {block(call.script ? "Output" : "Result", name, call.output === "" ? "(no output)" : call.output)}
    </li>
  );
}

/** Follows one Run and renders it. What the Run is doing comes from `useRun`; this only draws it. */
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
  // The Step the details are filtered to, if any.
  const [filterStep, setFilterStep] = useState<string | null>(null);
  const { finished, paused, pending } = model;
  const details = runDetails(model, filterStep);
  const branch = useRunBranch(runId, finished !== undefined);
  return (
    <section aria-label="Run view" className="run-view">
      <h2>Run view</h2>
      <p>
        Status: <strong>{model.status}</strong>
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
          selectedStep={filterStep}
          onSelect={(sel) => setFilterStep(sel?.step && sel.step !== filterStep ? sel.step : null)}
        />
      )}
      {changedSince && (
        <p role="status">
          The Workflow file has changed since this Run started. The graph shows the Workflow the Run used.
        </p>
      )}
      {workflow === null && (
        <p>The Workflow this Run used can't be read back from the Workspace, so its graph is not shown.</p>
      )}
      {filterStep && <p>Showing details for {filterStep}. Click it again or the empty canvas to show all.</p>}
      {finished?.error && <p role="alert">{finished.error}</p>}
      {paused && (
        <p role="alert">
          Paused at {paused.step}: {paused.reason}
        </p>
      )}
      {pending && (
        <section aria-label="Pending approval">
          <h3>Pending approval: {pending.step}</h3>
          <pre aria-label={`Output awaiting approval from ${pending.step}`}>{pending.output}</pre>
        </section>
      )}
      {details.approvals.length > 0 && (
        <ul aria-label="Approvals">
          {details.approvals.map((e, i) => (
            <li key={i}>
              {e.step}: {e.decision}
              {e.comment ? ` ("${e.comment}")` : ""}
            </li>
          ))}
        </ul>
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
      <ol aria-label="Steps">
        {details.visits.map((st, i) => (
          <li key={i} aria-current={st.state === "active" ? "step" : undefined}>
            {label(st)}: {st.state}
          </li>
        ))}
      </ol>
      <h3>Model activity</h3>
      <pre aria-label="Model activity">{details.activity}</pre>
      {details.toolCalls.length > 0 && (
        <>
          <h3>Tool calls</h3>
          <ol aria-label="Tool calls" className="tool-calls">
            {details.toolCalls.map((call, i) => (
              <ToolCallItem key={i} call={call} />
            ))}
          </ol>
        </>
      )}
      {details.measured.length > 0 && (
        <table aria-label="Measurements">
          <thead>
            <tr>
              <th>Step</th>
              <th>Input tokens</th>
              <th>Output tokens</th>
              <th>Cost</th>
              <th>Latency</th>
              <th>Attempts</th>
            </tr>
          </thead>
          <tbody>
            {details.measured.map((e, i) => (
              <Fragment key={i}>{row(e.step, e.measure)}</Fragment>
            ))}
            {!filterStep && row("Run total", details.total)}
          </tbody>
        </table>
      )}
      {details.scores.length > 0 && (
        <>
          <h3>Eval scores</h3>
          <table aria-label="Eval scores">
            <thead>
              <tr>
                <th>Step</th>
                <th>Eval</th>
                <th>Score</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {details.scores.map((e, i) => (
                <tr key={i}>
                  <th scope="row">{e.step}</th>
                  <td>{e.result.id}</td>
                  <td>{e.result.error ? "error" : e.result.score}</td>
                  <td>{e.result.error ?? e.result.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
            <h3>Output of {label(v)}</h3>
            <pre aria-label={`Output of ${label(v)}`}>{v.output}</pre>
          </div>
        ))}
      {finished && (
        <section aria-label="Run changes">
          <h3>Changes</h3>
          {branch.error && <p role="alert">{branch.error}</p>}
          {branch.discarded ? (
            <p>Branch discarded.</p>
          ) : (
            branch.diff !== null && (
              <pre aria-label="Run diff">{branch.diff === "" ? "This Run changed no files." : branch.diff}</pre>
            )
          )}
        </section>
      )}
      <ActionBar label="Run actions">
        {finished ? (
          !branch.discarded && (
            <button type="button" className="action-pill" onClick={() => void branch.discard()}>
              Discard branch
            </button>
          )
        ) : (
          <>
            {pending && <ApprovalControls actions={actions} />}
            {/* A pending approval too: a decision can be refused, leaving cancelling as the way out. */}
            {(pending || model.phase === "live" || model.phase === "paused") && (
              <button type="button" className="action-pill" onClick={() => void actions.cancel()}>
                Cancel Run
              </button>
            )}
          </>
        )}
        {actionError && <span role="alert">{actionError}</span>}
      </ActionBar>
    </section>
  );
}
