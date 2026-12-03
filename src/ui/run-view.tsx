import { Fragment, useEffect, useState } from "react";
import { ActionBar } from "./action-bar.js";
import { WorkflowCanvas, type StepStatus } from "./editor/canvas.js";
import { usd } from "./format.js";
import type { Measure, RunEvent, RunSummary, WorkflowEntry } from "./types.js";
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
    fetch(`/api/runs/${runId}/diff`)
      .then(async (res) => {
        const body = await res.json();
        if (res.ok) setDiff(body.diff);
        else if (body.code === "run-discarded") setDiscarded(true);
        else setError(body.error);
      })
      .catch((e) => setError(String(e)));
  }, [runId, finished]);
  async function discard() {
    const res = await fetch(`/api/runs/${runId}/discard`, { method: "POST" });
    if (res.ok) setDiscarded(true);
    else setError((await res.json()).error);
  }
  return { diff, discarded, error, discard };
}

/** The action bar's comment field with Approve and Reject pills, for the Step Output a paused Run waits on. */
function ApprovalControls({ runId, onDecided }: { runId: string; onDecided(): void }) {
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function decide(action: "approve" | "reject") {
    setError(null);
    const res = await fetch(`/api/runs/${runId}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ comment }),
    });
    if (res.ok) {
      setComment("");
      onDecided();
    } else setError((await res.json()).error);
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
  const [run, setRun] = useState<RunSummary>();
  // Bumped after the Operator acts, so the view reloads the Run and listens again.
  const [epoch, setEpoch] = useState(0);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // undefined until looked up, null when no Workflow in the Workspace matches the Run.
  const [workflow, setWorkflow] = useState<WorkflowEntry["workflow"] | null>();
  // The Step the details are filtered to, if any.
  const [filterStep, setFilterStep] = useState<string | null>(null);
  async function cancel() {
    const res = await fetch(`/api/runs/${runId}/cancel`, { method: "POST" });
    if (res.ok) setEpoch((n) => n + 1);
    else setCancelError((await res.json()).error);
  }
  useEffect(() => {
    setEvents([]);
    setRun(undefined);
    setCancelError(null);
    setFilterStep(null);
    setWorkflow(undefined);
    fetch(`/api/runs/${runId}`)
      .then((r) => r.json())
      .then((r: RunSummary) => {
        setRun(r);
        return fetch("/api/workflows")
          .then((w) => w.json())
          .then((all: WorkflowEntry[]) =>
            setWorkflow(all.find((w) => w.workflow?.name === r.workflowName)?.workflow ?? null),
          );
      })
      .catch(() => {});
    const source = new EventSource(`/api/runs/${runId}/events`);
    source.onmessage = (m) => {
      const event = JSON.parse(m.data) as RunEvent;
      setEvents((prev) => [...prev, event]);
      // Not on run-paused: a replayed pause may be followed by a decision. The server ends the stream itself.
      if (event.type === "run-finished") source.close();
    };
    source.onerror = () => source.close();
    return () => source.close();
  }, [runId, epoch]);
  const shown = filterStep ? events.filter((e) => e.step === filterStep) : events;
  const activity = shown
    .filter((e) => e.type === "activity")
    .map((e) => e.text)
    .join("");
  const finished = events.find((e) => e.type === "run-finished");
  const branch = useRunBranch(runId, finished !== undefined);
  // Paused now: the latest pause is not followed by a decision.
  const lastPause = events.findLastIndex((e) => e.type === "run-paused");
  const paused =
    lastPause >= 0 && !events.slice(lastPause).some((e) => e.type === "approval-decided")
      ? events[lastPause]
      : undefined;
  const pending = paused ? events.findLast((e) => e.type === "approval-requested") : undefined;
  const measured = shown.filter((e) => e.type === "step-measured" && e.measure);
  const sum = (f: (m: Measure) => number) => measured.reduce((n, e) => n + f(e.measure!), 0);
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
    const id = e.step as string;
    if (e.type === "step-started") {
      seen[id] = (seen[id] ?? 0) + 1;
      visits.push({ id, visit: seen[id], state: finished || paused ? "stopped" : "active" });
    } else if (e.type === "step-output") {
      const v = visits[visits.length - 1];
      if (v && v.id === id) Object.assign(v, { state: "done", output: e.output as string });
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
              <Fragment key={i}>{row(e.step!, e.measure!)}</Fragment>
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
              {shown
                .filter((e) => e.type === "step-scored" && e.result)
                .map((e, i) => (
                  <tr key={i}>
                    <th scope="row">{e.step}</th>
                    <td>{e.result!.id}</td>
                    <td>{e.result!.error ? "error" : e.result!.score}</td>
                    <td>{e.result!.error ?? e.result!.reason}</td>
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
