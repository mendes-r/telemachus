import type { Measure, RunRecord } from "../engine/index.js";
import { compact, cost, duration, modelLabel, num, when } from "./format.js";
import { CallDetails, Readable } from "./readable.js";
import { PROTOTYPE, useVariant, VariantD } from "./prototype-timeline/variants.js";
import { runLog, type LogProblem, type RunLog } from "./run-log.js";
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

/** The figures one only looks for when something stands out. A Step reached again by a loop says how many Visits it had. */
const detail = (m: Measure, step = false): [string, string][] => [
  ...(m.inheritedInputTokens
    ? ([["Input tokens", `${compact(m.inheritedInputTokens)} inherited · ${compact(m.ownInputTokens)} own`]] as [
        string,
        string,
      ][])
    : []),
  ["Turns", num(m.turns)],
  ...(step && m.visits > 1 ? ([["Visits", num(m.visits)]] as [string, string][]) : []),
  ["Attempts", num(m.attempts)],
  ...(m.questions ? ([["Questions", num(m.questions)]] as [string, string][]) : []),
  ...(m.waitedMs ? ([["Waited for you", duration(m.waitedMs)]] as [string, string][]) : []),
];

/**
 * What went wrong, and what to change about it, as an error log that folds: one line for each problem, opened to read
 * why and what to fix. Nothing when nothing did.
 */
export function Problems({ problems }: { problems: LogProblem[] }) {
  if (problems.length === 0) return null;
  return (
    <section aria-label="Problems" className="perf-log perf-errors">
      <details open>
        <summary>Problems ({problems.length})</summary>
        <ul>
          {problems.map((p, i) => (
            <li key={i}>
              <details>
                <summary>
                  <span className="log-level">ERROR</span> {p.step ? `${p.step}: ` : ""}
                  {p.title}
                </summary>
                <pre>{p.reason}</pre>
                {p.fix && <p>Fix: {p.fix}</p>}
              </details>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/**
 * Each Step once: a bar for its share of the Run's time, its figures, and what it ran, to see what went wrong or was
 * never done. The figures arrive when the Step finishes.
 */
function Steps({
  model,
  steps,
  total,
  links,
  models,
}: {
  model: RunModel;
  models?: RunRecord["models"];
  steps: RunLog["steps"];
  total: Measure;
  links: Record<string, string | undefined>;
}) {
  return (
    <ul className="perf-steps perf-log" aria-label="Step figures">
      {steps.map(({ step, calls, output }) => {
        const { measured, total: m } = runDetails(model, step);
        const result = output !== undefined && (
          <details>
            <summary>Output</summary>
            <Readable text={output} />
          </details>
        );
        return (
          <li key={step} data-step={step}>
            <div className="perf-step-head">
              <strong>{step}</strong>
              <TraceLink href={links[step]} />
            </div>
            {models?.[step] && <small className="perf-model">{modelLabel(models[step])}</small>}
            {measured.length > 0 && (
              <>
                {!PROTOTYPE && (
                  <div className="perf-share" title="Share of the Run's time">
                    <span style={{ width: `${total.latencyMs ? (100 * m.latencyMs) / total.latencyMs : 0}%` }} />
                  </div>
                )}
                <Figures figures={[...headline(m), ...detail(m, true)]} />
              </>
            )}
            {calls.length === 0 ? (
              <>
                <p className="perf-none">No tool calls</p>
                {result}
              </>
            ) : (
              <details>
                <summary>
                  {calls.length} {calls.length === 1 ? "tool call" : "tool calls"}
                </summary>
                <ul>
                  {calls.map((c, i) => (
                    <li key={i}>
                      <details>
                        <summary data-failed={c.failed || undefined}>
                          <code>{c.tool}</code> {c.what}
                        </summary>
                        <CallDetails tool={c.tool} args={c.args} result={c.result} />
                      </details>
                    </li>
                  ))}
                </ul>
                {result}
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The figures of one Run, kept up to date from its own events as each Step finishes. */
function CurrentRun({ runId }: { runId: string }) {
  const { model, run } = useRun(runId);
  // Only the Langfuse links come from the Run store's figures; they exist once the Run is saved.
  const stored = usePerformance()?.runs.find((r) => r.runId === runId);
  const { total, measured } = runDetails(model, null);
  const { problems, steps } = runLog(model);
  const [variant] = useVariant();
  const figures = (
    <div className="performance">
      <div className="perf-head">
        <strong>{run?.workflowName}</strong>
        <span className="perf-status run-status" data-status={model.status}>
          {model.phase === "loading" ? "loading…" : model.status}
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
      <Problems problems={problems} />
      {steps.length > 0 && (
        <>
          <h3>Steps</h3>
          <Steps
            model={model}
            steps={steps}
            total={total}
            models={run?.models}
            links={Object.fromEntries(Object.entries(stored?.steps ?? {}).map(([id, s]) => [id, s.traceUrl]))}
          />
        </>
      )}
    </div>
  );
  return PROTOTYPE && variant === "D" ? <VariantD model={model}>{figures}</VariantD> : figures;
}

/** Run mode's Performance band: the figures of the Run that is open. */
export function PerformanceScreen({ runId }: { runId: string | null }) {
  if (!runId) return <p>Start a Run, or open one from Runs, to see its figures.</p>;
  return <CurrentRun key={runId} runId={runId} />;
}
