import type { RunRecord } from "../../engine/index.js";
import { Section } from "../editor/panels.js";
import { secs, usd } from "../format.js";
import { runDetails, type RunModel } from "../run-model.js";
import { VersionBadge } from "../version-badge.js";
import { inputsLine } from "./format-inputs.js";
import type { RunSelection } from "./run-mode-state.js";
import { EvalScores, Measurements } from "./tables.js";
import type { RunBranch } from "./use-run-branch.js";
import { visitLabel } from "./visit-label.js";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function changesSummary(finished: boolean, branch: RunBranch) {
  if (!finished) return "Not finished";
  if (branch.discarded) return "Discarded";
  if (branch.error) return "Unavailable";
  if (branch.diff === null) return "Loading";
  return count(branch.diff.match(/^diff --git /gm)?.length ?? 0, "file");
}

/** The panel with a Run open and nothing selected: the Run. */
export function RunSummary({
  name,
  run,
  model,
  branch,
  onSelect,
}: {
  name: string;
  run: RunRecord | undefined;
  model: RunModel;
  branch: RunBranch;
  onSelect: (selection: RunSelection) => void;
}) {
  const { finished, paused, visits } = model;
  const details = runDetails(model, null);
  const now = finished ? undefined : (paused?.step ?? visits.at(-1)?.id);
  const last = finished ? visits.findLast((v) => v.output !== undefined) : undefined;
  const measuredSteps = [...new Set(details.measured.map((e) => e.step))];
  const inputs = Object.entries(run?.inputs ?? {});
  return (
    <section aria-label="Run summary">
      <h3>{name}</h3>
      <p>
        Status: <strong className={`status-${model.status}`}>{model.status}</strong>
        {run && (
          <>
            {" "}
            <VersionBadge run={run} />
          </>
        )}
      </p>
      {run && <p>Started: {new Date(run.startedAt).toLocaleString()}</p>}
      {finished?.error && <p role="alert">{finished.error}</p>}
      {paused && (
        <p role="alert">
          Paused at {paused.step}: {paused.reason}
        </p>
      )}
      {now && (
        <p>
          Now:{" "}
          <button type="button" className="link" onClick={() => onSelect({ step: now })}>
            {now}
          </button>
        </p>
      )}
      {last && (
        <>
          <h3>Output of {visitLabel(last)}</h3>
          <pre className="output" tabIndex={0} aria-label={`Output of ${visitLabel(last)}`}>
            {last.output}
          </pre>
        </>
      )}
      <Section title="Run Inputs" summary={run && inputs.length ? inputsLine(run.inputs) : "None"}>
        <dl>
          {inputs.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{String(value)}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Steps taken" summary={count(visits.length, "Visit")}>
        <ol aria-label="Steps">
          {visits.map((v, i) => (
            <li key={i} aria-current={v.state === "active" ? "step" : undefined}>
              <button type="button" className="link" onClick={() => onSelect({ step: v.id, visit: v.visit })}>
                {visitLabel(v)}
              </button>
              : {v.state}
            </li>
          ))}
        </ol>
      </Section>
      <Section title="Cost and time" summary={`${usd(details.total.costUsd)}, ${secs(details.total.latencyMs)}`}>
        <Measurements
          rows={[
            ...measuredSteps.map((id) => ({ label: id, measure: runDetails(model, id).total })),
            { label: "Run total", measure: details.total },
          ]}
        />
      </Section>
      <Section title="Evals" summary={details.scores.length ? count(details.scores.length, "score") : "None"}>
        <EvalScores scores={details.scores} />
      </Section>
      <Section title="Changes" summary={changesSummary(finished !== undefined, branch)}>
        <section aria-label="Run changes">
          {branch.error && <p role="alert">{branch.error}</p>}
          {branch.discarded ? (
            <p>Branch discarded.</p>
          ) : (
            branch.diff !== null && (
              <pre className="output" tabIndex={0} aria-label="Run diff">
                {branch.diff === "" ? "This Run changed no files." : branch.diff}
              </pre>
            )
          )}
        </section>
      </Section>
    </section>
  );
}
