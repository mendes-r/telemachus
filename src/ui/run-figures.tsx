import { useEffect, useRef } from "react";
import type { Measure, RunRecord } from "../engine/index.js";
import { compact, cost, duration, modelLabel, num, when } from "./format.js";
import { CallDetails, Readable } from "./readable.js";
import { runLog, type LogProblem, type RunLog } from "./run-log.js";
import { runDetails, type RunDetails, type RunModel } from "./run-model.js";
import type { PickedStep } from "./run-panel.js";
import { usePerformance } from "./use-live-data.js";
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

const headline = ({ total: m, durationMs }: RunDetails): [string, string][] => [
  ["Cost", cost(m)],
  ["Time", duration(durationMs)],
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
 * Each Step once: its figures, and what it ran, to see what went wrong or was never done. The figures arrive when the Step finishes.
 */
function Steps({
  model,
  steps,
  links,
  models,
}: {
  model: RunModel;
  models?: RunRecord["models"];
  steps: RunLog["steps"];
  links: Record<string, string | undefined>;
}) {
  return (
    <ul className="perf-steps perf-log" aria-label="Step figures">
      {steps.map(({ step, calls, output }) => {
        const details = runDetails(model, step);
        const { measured, total: m } = details;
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
                <Figures figures={[...headline(details), ...detail(m, true)]} />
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

/**
 * The figures of one Run, kept up to date from its own events as each Step finishes. A Step or visit that is picked has
 * its Step's figures brought into view.
 */
export function RunFigures({
  model,
  run,
  picked,
  shown,
}: {
  model: RunModel;
  run?: RunRecord;
  picked: PickedStep | null;
  /** Whether the figures are in view: nothing scrolls while they are not. */
  shown: boolean;
}) {
  // Only the Langfuse links come from the Run store's figures; they exist once the Run is saved.
  const stored = usePerformance()?.runs.find((r) => r.runId === run?.id);
  const details = runDetails(model, null);
  const { total, measured } = details;
  const { problems, steps } = runLog(model);
  const figures = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shown || !picked) return;
    const step = figures.current?.querySelector(`[data-step="${CSS.escape(picked.step)}"]`);
    step?.scrollIntoView({ block: "start" });
    step?.animate([{ background: "var(--frame-muted)" }, { background: "transparent" }], 1200);
  }, [picked, shown]);
  return (
    <div className="performance" ref={figures}>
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
          <Figures large figures={headline(details)} />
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
            models={run?.models}
            links={Object.fromEntries(Object.entries(stored?.steps ?? {}).map(([id, s]) => [id, s.traceUrl]))}
          />
        </>
      )}
    </div>
  );
}
