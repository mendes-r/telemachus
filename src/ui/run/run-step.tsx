import type { Step } from "../../engine/workflow-schema.js";
import { STATUS } from "../editor/canvas.js";
import { count, Section } from "../editor/panels.js";
import { secs, usd } from "../format.js";
import { runDetails, type RunDetails, type RunModel, type ToolCall, type Visit } from "../run-model.js";
import type { StepSelection } from "./run-mode-state.js";
import { StepAnatomy } from "./step-anatomy.js";
import { EvalScores, Measurements } from "./tables.js";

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
        <code>{call.tool}</code>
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

const text = (label: string, value: string) => (
  <pre className="output" tabIndex={0} aria-label={label}>
    {value}
  </pre>
);

/** What a Visit has to show for itself: its Output, why it has none, or the model's text while it is still working. */
function Result({
  model,
  visit,
  latest,
  details,
}: {
  model: RunModel;
  visit: Visit;
  /** Whether this is the Step's latest Visit: only that one can be where the Run paused or failed. */
  latest: boolean;
  details: RunDetails;
}) {
  const approved = details.approvals.find((a) => a.decision === "approved");
  if (visit.output !== undefined)
    return (
      <>
        <h3>Output</h3>
        {text("Output", visit.output)}
        {approved && <p>Approved{approved.comment ? ` ("${approved.comment}")` : ""}</p>}
      </>
    );
  if (visit.state === "active")
    return (
      <>
        <h3>Model text so far</h3>
        {text("Model text so far", details.attemptActivity)}
      </>
    );
  const error = !latest
    ? undefined
    : model.paused?.step === visit.id
      ? model.paused.reason
      : // A failed Run stopped at the last Step it was on.
        model.visits.at(-1) === visit
        ? model.finished?.error
        : undefined;
  return error ? (
    <>
      <h3>Error</h3>
      {text("Error", error)}
    </>
  ) : (
    <p>No Output</p>
  );
}

/** Everything else about a Visit, folded away. */
function VisitSections({ details }: { details: RunDetails }) {
  const { rejected, toolCalls, activity, measured, total, scores, skillsLoaded } = details;
  const refused = toolCalls.filter((c) => c.refused).length;
  return (
    <>
      {/* Ticket 07 turns this into marks on the Skills above. */}
      {skillsLoaded.length > 0 && (
        <ul aria-label="Skills loaded">
          {skillsLoaded.map((e, i) => (
            <li key={i}>
              {e.skill} ({e.how})
            </li>
          ))}
        </ul>
      )}
      <Section title="Attempts" summary={rejected.length ? `${rejected.length} rejected` : "None rejected"}>
        <ol className="rows">
          {rejected.map((r) => (
            <li key={r.attempt}>
              <p>
                <strong>Attempt {r.attempt}</strong>:{" "}
                {r.errors ? r.errors.join("; ") : `Rejected by the Operator: "${r.comment}"`}
              </p>
              {text(`Rejected Output of Attempt ${r.attempt}`, r.output)}
            </li>
          ))}
        </ol>
      </Section>
      <Section
        title="Tool calls"
        summary={
          toolCalls.length ? `${count(toolCalls.length, "call")}${refused ? `, ${refused} refused` : ""}` : "None"
        }
      >
        <ol aria-label="Tool calls" className="tool-calls">
          {toolCalls.map((call, i) => (
            <ToolCallItem key={i} call={call} />
          ))}
        </ol>
      </Section>
      <Section title="Model text" summary={activity ? count(activity.length, "character") : "None"}>
        {activity && text("Model text", activity)}
      </Section>
      <Section
        title="Cost and time"
        summary={measured.length ? `${usd(total.costUsd)}, ${secs(total.latencyMs)}` : "Not measured"}
      >
        {measured.length > 0 && <Measurements rows={measured.map((e) => ({ label: e.step, measure: e.measure }))} />}
      </Section>
      <Section title="Evals" summary={scores.length ? count(scores.length, "score") : "None"}>
        {scores.length > 0 && <EvalScores scores={scores} />}
      </Section>
    </>
  );
}

/** The panel with a Run open and a Step selected: the Step in this Run, one Visit at a time. */
export function RunStep({
  model,
  step,
  selection,
  onSelect,
}: {
  model: RunModel;
  /** Absent when the Run's Workflow can't be read back. */
  step: Step | undefined;
  selection: StepSelection;
  onSelect: (selection: StepSelection) => void;
}) {
  const id = selection.step;
  const visits = model.visits.filter((v) => v.id === id);
  const latest = visits.at(-1);
  // No Visit named means the latest one, so a Step reached again while selected moves on to the new Visit.
  const visit = visits.find((v) => v.visit === selection.visit) ?? latest;
  const details = visit && runDetails(model, id, visit.visit);
  const status = visit === latest ? model.stepStatus[id] : "succeeded";
  return (
    <section aria-label={`Step ${id}`}>
      <h3>{id}</h3>
      <p>{visit ? status && STATUS[status].label : "Not visited"}</p>
      {visits.length > 1 && (
        <div role="group" aria-label="Visit" className="visit-chooser">
          Visit
          {visits.map((v) => (
            <button
              key={v.visit}
              type="button"
              aria-label={`Visit ${v.visit}`}
              aria-pressed={v === visit}
              // Choosing the latest Visit keeps following the Step; choosing an earlier one stays there.
              onClick={() => onSelect(v === latest ? { step: id } : { step: id, visit: v.visit })}
            >
              {v.visit}
            </button>
          ))}
        </div>
      )}
      {visit && details && <Result model={model} visit={visit} latest={visit === latest} details={details} />}
      {step && <StepAnatomy step={step} />}
      {/* Keyed by the Visit, so a fold opened for one doesn't carry over to another. */}
      {visit && details && <VisitSections key={visit.visit} details={details} />}
    </section>
  );
}
