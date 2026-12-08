import type { Measure } from "../engine/index.js";
import { compact, cost, duration, num, when } from "./format.js";
import { runLog } from "./run-log.js";
import { runDetails, type RunModel } from "./run-model.js";
import { usePerformance } from "./use-live-data.js";
import { useRun } from "./use-run.js";
import { VersionBadge } from "./version-badge.js";

function TraceLink({ href }: { href?: string }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      Trace
    </a>
  ) : null;
}

/** Named figures, side by side and wrapping: the name small above the value. */
function Figures({ figures, large }: { figures: [string, string][]; large?: boolean }) {
  return (
    <dl className={large ? "perf-figures large" : "perf-figures"}>
      {figures.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const headline = (m: Measure): [string, string][] => [
  ["Cost", cost(m)],
  ["Time", duration(m.latencyMs)],
  ["Tokens", `${compact(m.inputTokens)} in · ${compact(m.outputTokens)} out`],
];

/** The figures one only looks for when something stands out. */
const detail = (m: Measure): [string, string][] => [
  ...(m.inheritedInputTokens
    ? ([["Inherited input", `${compact(m.inheritedInputTokens)} in · ${compact(m.ownInputTokens)} own`]] as [
        string,
        string,
      ][])
    : []),
  ["Turns", num(m.turns)],
  ["Attempts", num(m.attempts)],
  ...(m.questions ? ([["Questions", num(m.questions)]] as [string, string][]) : []),
  ...(m.waitedMs ? ([["Waited for you", duration(m.waitedMs)]] as [string, string][]) : []),
];

/** Each measured Step, with a bar for its share of the Run's time: where the time went is seen without reading. */
function Steps({
  model,
  total,
  links,
}: {
  model: RunModel;
  total: Measure;
  links: Record<string, string | undefined>;
}) {
  const ids = [...new Set(runDetails(model, null).measured.map((e) => e.step))];
  return (
    <ul className="perf-steps" aria-label="Step figures">
      {ids.map((id) => {
        const { total: m, scores } = runDetails(model, id);
        return (
          <li key={id}>
            <div className="perf-step-head">
              <strong>{id}</strong>
              <TraceLink href={links[id]} />
            </div>
            <div className="perf-share" title="Share of the Run's time">
              <span style={{ width: `${total.latencyMs ? (100 * m.latencyMs) / total.latencyMs : 0}%` }} />
            </div>
            <Figures figures={[...headline(m), ...detail(m)]} />
            {scores.map((s) => (
              <p key={s.result.id} className="perf-score">
                {s.result.id}: <strong>{s.result.score ?? (s.result.limited ? "limit reached" : "error")}</strong>
                <small>{s.result.error ?? s.result.reason}</small>
              </p>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

/** The problems with what to change, then everything each Step ran: to see what went wrong, or was never done. */
function Log({ model }: { model: RunModel }) {
  const { problems, steps } = runLog(model);
  return (
    <section aria-label="Run log" className="perf-log">
      <h3>Problems</h3>
      {problems.length === 0 && <p>No errors or refusals. If something is missing, check what each Step ran.</p>}
      <ul>
        {problems.map((p, i) => (
          <li key={i} className="perf-problem">
            <strong>
              {p.step ? `${p.step}: ` : ""}
              {p.title}
            </strong>
            <pre>{p.reason}</pre>
            {p.fix && <p>Fix: {p.fix}</p>}
          </li>
        ))}
      </ul>
      <h3>What each Step ran</h3>
      {steps.map((s) => (
        <details key={s.step}>
          <summary>
            {s.step} ({s.calls.length} {s.calls.length === 1 ? "call" : "calls"})
          </summary>
          <ul>
            {s.calls.map((c, i) => (
              <li key={i}>
                <details>
                  <summary data-failed={c.failed || undefined}>
                    <code>{c.tool}</code> {c.what}
                  </summary>
                  <pre>{c.result}</pre>
                </details>
              </li>
            ))}
          </ul>
          {s.output !== undefined && (
            <details>
              <summary>Output</summary>
              <pre>{s.output}</pre>
            </details>
          )}
        </details>
      ))}
    </section>
  );
}

/** The figures of one Run, kept up to date from its own events as each Step finishes. */
function CurrentRun({ runId }: { runId: string }) {
  const { model, run } = useRun(runId);
  // Only the Langfuse links come from the Run store's figures; they exist once the Run is saved.
  const stored = usePerformance()?.runs.find((r) => r.runId === runId);
  const { total, measured } = runDetails(model, null);
  return (
    <div className="performance">
      <div className="perf-head">
        <strong>{run?.workflowName}</strong>
        <span className="perf-status" data-status={model.status}>
          {model.status}
        </span>
      </div>
      {run && (
        <small>
          {when(run.startedAt)} · <VersionBadge run={run} /> <TraceLink href={stored?.traceUrl} />
        </small>
      )}
      {measured.length === 0 ? (
        <p>Figures appear as each Step finishes.</p>
      ) : (
        <>
          <Figures large figures={headline(total)} />
          <Figures figures={detail(total)} />
        </>
      )}
      <Log model={model} />
      {measured.length > 0 && (
        <>
          <h3>Steps</h3>
          <Steps
            model={model}
            total={total}
            links={Object.fromEntries(Object.entries(stored?.steps ?? {}).map(([id, s]) => [id, s.traceUrl]))}
          />
        </>
      )}
    </div>
  );
}

/** Run mode's Performance band: the figures of the Run that is open. */
export function PerformanceScreen({ runId }: { runId: string | null }) {
  if (!runId) return <p>Start a Run, or open one from Runs, to see its figures.</p>;
  return <CurrentRun key={runId} runId={runId} />;
}
