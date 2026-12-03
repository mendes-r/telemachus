import { Fragment, useEffect, useState } from "react";
import { ActionBar } from "./action-bar.js";
import { WorkflowCanvas, type StepStatus } from "./editor/canvas.js";
import { usd } from "./format.js";
import type { Measure, RunEvent, RunRecord, WorkflowEntry } from "../engine/index.js";
import { api, ApiError, errorMessage } from "./api.js";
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
function ApprovalControls({ runId, onDecided }: { runId: string; onDecided(): void }) {
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function decide(action: "approve" | "reject") {
    setError(null);
    try {
      if (action === "approve") await api.runs.approve(runId);
      else await api.runs.reject(runId, comment);
      setComment("");
      onDecided();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <>
      <input
        type="text"
        aria-label="Comment (required to reject)"
        placeholder="Comment (required to reject)"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <button type="button" className="action-pill" onClick={() => void decide("approve")}>
        Approve
      </button>
      <button
        type="button"
        className="action-pill"
        onClick={() => void decide("reject")}
        disabled={comment.trim() === ""}
      >
        Reject
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

/** The events of one type, narrowed to that type's fields. */
function ofType<T extends RunEvent["type"]>(events: RunEvent[], type: T) {
  return events.filter((e): e is Extract<RunEvent, { type: T }> => e.type === type);
}

interface Visit {
  id: string;
  visit: number;
  state: string;
  output?: string;
}

/**
 * The status each visited Step shows on the graph. A Step that never produced Output is running, waiting at its approval,
 * or, once the Run has finished, failed only if the Run itself failed. A cancelled Run stopped it, so it counts as not started.
 */
function deriveStepStatus(
  visits: Visit[],
  finishedStatus: string | undefined,
  pausedStep: string | undefined,
): Record<string, StepStatus> {
  const status: Record<string, StepStatus> = {};
  for (const v of visits) {
    if (v.state === "done") status[v.id] = "succeeded";
    else if (finishedStatus === "failed") status[v.id] = "failed";
    else if (finishedStatus) status[v.id] = "not-started";
    else status[v.id] = "running";
  }
  if (pausedStep) status[pausedStep] = "waiting";
  return status;
}

export function RunView({ runId }: { runId: string }) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [run, setRun] = useState<RunRecord>();
  // Bumped after the Operator acts, so the view reloads the Run and listens again.
  const [epoch, setEpoch] = useState(0);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // undefined until looked up, null when no Workflow in the Workspace matches the Run.
  const [workflow, setWorkflow] = useState<WorkflowEntry["workflow"] | null>();
  // The Step the details are filtered to, if any.
  const [filterStep, setFilterStep] = useState<string | null>(null);
  async function cancel() {
    try {
      await api.runs.cancel(runId);
      setEpoch((n) => n + 1);
    } catch (e) {
      setCancelError(errorMessage(e));
    }
  }
  useEffect(() => {
    setEvents([]);
    setRun(undefined);
    setCancelError(null);
    setFilterStep(null);
    setWorkflow(undefined);
    api.runs
      .get(runId)
      .then((r) => {
        setRun(r);
        return api.workflows
          .list()
          .then((all) => setWorkflow(all.find((w) => w.workflow?.name === r.workflowName)?.workflow ?? null));
      })
      // The header and graph are optional: the event stream below still shows the Run.
      .catch(() => {});
    const stop = api.runs.events(runId, (event) => {
      setEvents((prev) => [...prev, event]);
      // Not on run-paused: a replayed pause may be followed by a decision. The server ends the stream itself.
      if (event.type === "run-finished") stop();
    });
    return stop;
  }, [runId, epoch]);
  const shown = filterStep ? events.filter((e) => "step" in e && e.step === filterStep) : events;
  const activity = shown
    .filter((e) => e.type === "activity")
    .map((e) => e.text)
    .join("");
  const finished = events.find((e) => e.type === "run-finished");
  const branch = useRunBranch(runId, finished !== undefined);
  // Paused now: the latest pause is not followed by a decision.
  const lastPause = events.findLastIndex((e) => e.type === "run-paused");
  const lastPauseEvent = lastPause >= 0 ? events[lastPause] : undefined;
  const paused =
    lastPauseEvent?.type === "run-paused" && !events.slice(lastPause).some((e) => e.type === "approval-decided")
      ? lastPauseEvent
      : undefined;
  const pending = paused ? events.findLast((e) => e.type === "approval-requested") : undefined;
  const measured = ofType(shown, "step-measured");
  const sum = (f: (m: Measure) => number) => measured.reduce((n, e) => n + f(e.measure), 0);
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
  // The path taken: one entry per visit, so a Step reached again by a loop appears again.
  const visits: Visit[] = [];
  const seen: Record<string, number> = {};
  for (const e of events) {
    if (e.type === "step-started") {
      seen[e.step] = (seen[e.step] ?? 0) + 1;
      visits.push({ id: e.step, visit: seen[e.step], state: finished || paused ? "stopped" : "active" });
    } else if (e.type === "step-output") {
      const v = visits[visits.length - 1];
      if (v && v.id === e.step) Object.assign(v, { state: "done", output: e.output });
    }
  }
  const stepStatus = deriveStepStatus(visits, finished?.status, paused?.step);
  const shownVisits = filterStep ? visits.filter((v) => v.id === filterStep) : visits;
  const label = (v: { id: string; visit: number }) => (v.visit > 1 ? `${v.id} (visit ${v.visit})` : v.id);
  return (
    <section aria-label="Run view" className="run-view">
      <h2>Run view</h2>
      <p>
        Status: <strong>{finished ? finished.status : paused ? "paused" : "running"}</strong>
        {run && (
          <>
            {" "}
            <VersionBadge run={run} />
          </>
        )}
      </p>
      {workflow && (
        <WorkflowCanvas
          workflow={workflow}
          readOnly
          stepStatus={Object.fromEntries(
            workflow.steps.map((st) => [st.id, stepStatus[st.id] ?? ("not-started" as const)]),
          )}
          selectedStep={filterStep}
          onSelect={(sel) => setFilterStep(sel?.step && sel.step !== filterStep ? sel.step : null)}
        />
      )}
      {workflow === null && <p>The Workflow of this Run is no longer in the Workspace, so its graph is not shown.</p>}
      {filterStep && <p>Showing details for {filterStep}. Click it again or the empty canvas to show all.</p>}
      {finished?.error && <p role="alert">{finished.error}</p>}
      {paused && (
        <p role="alert">
          Paused at {paused.step}: {paused.reason}
        </p>
      )}
      {pending && !finished && (
        <section aria-label="Pending approval">
          <h3>Pending approval: {pending.step}</h3>
          <pre aria-label={`Output awaiting approval from ${pending.step}`}>{pending.output ?? ""}</pre>
        </section>
      )}
      {shown.some((e) => e.type === "approval-decided") && (
        <ul aria-label="Approvals">
          {shown
            .filter((e) => e.type === "approval-decided")
            .map((e, i) => (
              <li key={i}>
                {e.step}: {e.decision}
                {e.comment ? ` ("${e.comment}")` : ""}
              </li>
            ))}
        </ul>
      )}
      {shown.some((e) => e.type === "attempt-failed") && (
        <>
          <h3>Failed attempts</h3>
          <ul aria-label="Failed attempts">
            {shown
              .filter((e) => e.type === "attempt-failed")
              .map((e, i) => (
                <li key={i}>
                  {e.step}: attempt {e.attempt} of {e.maxAttempts} failed: {e.errors?.join("; ")}
                </li>
              ))}
          </ul>
        </>
      )}
      <ol aria-label="Steps">
        {shownVisits.map((st, i) => (
          <li key={i} aria-current={st.state === "active" ? "step" : undefined}>
            {label(st)}: {st.state}
          </li>
        ))}
      </ol>
      <h3>Model activity</h3>
      <pre aria-label="Model activity">{activity}</pre>
      {measured.length > 0 && (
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
            {measured.map((e, i) => (
              <Fragment key={i}>{row(e.step, e.measure)}</Fragment>
            ))}
            {!filterStep &&
              row("Run total", {
                inputTokens: sum((m) => m.inputTokens),
                outputTokens: sum((m) => m.outputTokens),
                costUsd: sum((m) => m.costUsd),
                latencyMs: sum((m) => m.latencyMs),
                attempts: sum((m) => m.attempts),
              })}
          </tbody>
        </table>
      )}
      {shown.some((e) => e.type === "step-scored") && (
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
              {ofType(shown, "step-scored").map((e, i) => (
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
      {shown.some((e) => e.type === "skill-loaded") && (
        <>
          <h3>Skills loaded</h3>
          <ul aria-label="Skills loaded">
            {shown
              .filter((e) => e.type === "skill-loaded")
              .map((e, i) => (
                <li key={i}>
                  {e.step}: {e.skill} ({e.how})
                </li>
              ))}
          </ul>
        </>
      )}
      {shownVisits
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
        ) : pending ? (
          <ApprovalControls runId={runId} onDecided={() => setEpoch((n) => n + 1)} />
        ) : run?.status === "running" && !paused ? (
          <>
            <button type="button" className="action-pill" onClick={() => void cancel()}>
              Cancel Run
            </button>
            {cancelError && <span role="alert">{cancelError}</span>}
          </>
        ) : null}
      </ActionBar>
    </section>
  );
}
