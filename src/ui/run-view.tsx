import { Fragment, useEffect, useState } from "react";
import { usd } from "./format.js";
import type { Measure, RunEvent, RunSummary } from "./types.js";
import { VersionBadge } from "./version-badge.js";

/** The diff of a finished Run's branch, with a button to discard the branch and worktree. Telemachus never merges. */
function RunBranch({ runId }: { runId: string }) {
  const [diff, setDiff] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDiff(null);
    setDiscarded(false);
    setError(null);
    fetch(`/api/runs/${runId}/diff`)
      .then(async (res) => {
        const body = await res.json();
        if (res.ok) setDiff(body.diff);
        else if (body.code === "run-discarded") setDiscarded(true);
        else setError(body.error);
      })
      .catch((e) => setError(String(e)));
  }, [runId]);
  async function discard() {
    const res = await fetch(`/api/runs/${runId}/discard`, { method: "POST" });
    if (res.ok) setDiscarded(true);
    else setError((await res.json()).error);
  }
  return (
    <section aria-label="Run changes">
      <h3>Changes</h3>
      {error && <p role="alert">{error}</p>}
      {discarded ? (
        <p>Branch discarded.</p>
      ) : (
        diff !== null && (
          <>
            <pre aria-label="Run diff">{diff === "" ? "This Run changed no files." : diff}</pre>
            <button onClick={discard}>Discard branch</button>
          </>
        )
      )}
    </section>
  );
}

/** Approve, or reject with a required comment, the Step Output a paused Run waits on. */
function ApprovalPanel({
  runId,
  step,
  output,
  onDecided,
}: {
  runId: string;
  step: string;
  output: string;
  onDecided(): void;
}) {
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
    <section aria-label="Pending approval">
      <h3>Pending approval: {step}</h3>
      <pre aria-label={`Output awaiting approval from ${step}`}>{output}</pre>
      {error && <p role="alert">{error}</p>}
      <label>
        Comment (required to reject)
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <button onClick={() => decide("approve")}>Approve</button>{" "}
      <button onClick={() => decide("reject")} disabled={comment.trim() === ""}>
        Reject with comment
      </button>
    </section>
  );
}

export function RunView({ runId }: { runId: string }) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [run, setRun] = useState<RunSummary>();
  // Bumped after the Operator acts, so the view reloads the Run and listens again.
  const [epoch, setEpoch] = useState(0);
  const [cancelError, setCancelError] = useState<string | null>(null);
  async function cancel() {
    const res = await fetch(`/api/runs/${runId}/cancel`, { method: "POST" });
    if (res.ok) setEpoch((n) => n + 1);
    else setCancelError((await res.json()).error);
  }
  useEffect(() => {
    setEvents([]);
    setRun(undefined);
    setCancelError(null);
    fetch(`/api/runs/${runId}`)
      .then((r) => r.json())
      .then(setRun)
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
  const activity = events
    .filter((e) => e.type === "activity")
    .map((e) => e.text)
    .join("");
  const finished = events.find((e) => e.type === "run-finished");
  // Paused now: the latest pause is not followed by a decision.
  const lastPause = events.findLastIndex((e) => e.type === "run-paused");
  const paused =
    lastPause >= 0 && !events.slice(lastPause).some((e) => e.type === "approval-decided")
      ? events[lastPause]
      : undefined;
  const pending = paused ? events.findLast((e) => e.type === "approval-requested") : undefined;
  const measured = events.filter((e) => e.type === "step-measured" && e.measure);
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
  const visits: { id: string; visit: number; state: string; output?: string }[] = [];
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
  const label = (v: { id: string; visit: number }) => (v.visit > 1 ? `${v.id} (visit ${v.visit})` : v.id);
  return (
    <section aria-label="Run view">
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
      {finished?.error && <p role="alert">{finished.error}</p>}
      {paused && (
        <p role="alert">
          Paused at {paused.step}: {paused.reason}
        </p>
      )}
      {pending && !finished && (
        <ApprovalPanel
          runId={runId}
          step={pending.step!}
          output={pending.output ?? ""}
          onDecided={() => setEpoch((n) => n + 1)}
        />
      )}
      {!finished && (
        <p>
          <button onClick={cancel}>Cancel Run</button>
          {cancelError && <span role="alert"> {cancelError}</span>}
        </p>
      )}
      {events.some((e) => e.type === "approval-decided") && (
        <ul aria-label="Approvals">
          {events
            .filter((e) => e.type === "approval-decided")
            .map((e, i) => (
              <li key={i}>
                {e.step}: {e.decision}
                {e.comment ? ` ("${e.comment}")` : ""}
              </li>
            ))}
        </ul>
      )}
      {events.some((e) => e.type === "attempt-failed") && (
        <>
          <h3>Failed attempts</h3>
          <ul aria-label="Failed attempts">
            {events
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
        {visits.map((st, i) => (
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
            {row("Run total", {
              inputTokens: sum((m) => m.inputTokens),
              outputTokens: sum((m) => m.outputTokens),
              costUsd: sum((m) => m.costUsd),
              latencyMs: sum((m) => m.latencyMs),
              attempts: sum((m) => m.attempts),
            })}
          </tbody>
        </table>
      )}
      {events.some((e) => e.type === "step-scored") && (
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
              {events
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
      {events.some((e) => e.type === "skill-loaded") && (
        <>
          <h3>Skills loaded</h3>
          <ul aria-label="Skills loaded">
            {events
              .filter((e) => e.type === "skill-loaded")
              .map((e, i) => (
                <li key={i}>
                  {e.step}: {e.skill} ({e.how})
                </li>
              ))}
          </ul>
        </>
      )}
      {visits
        .filter((v) => v.output !== undefined)
        .map((v, i) => (
          <div key={i}>
            <h3>Output of {label(v)}</h3>
            <pre aria-label={`Output of ${label(v)}`}>{v.output}</pre>
          </div>
        ))}
      {finished && <RunBranch runId={runId} />}
    </section>
  );
}
