import { STATUS } from "../editor/canvas.js";
import { runDetails, type RunModel, type ToolCall } from "../run-model.js";
import type { StepSelection } from "./run-mode-state.js";
import { EvalScores, Measurements } from "./tables.js";
import { visitLabel } from "./visit-label.js";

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

/** The panel with a Run open and a Step selected: what happened to that Step. */
export function RunStep({ model, selection }: { model: RunModel; selection: StepSelection }) {
  const { step, visit } = selection;
  const details = runDetails(model, step);
  const status = model.stepStatus[step];
  return (
    <section aria-label={`Step ${step}`}>
      <h3>{step}</h3>
      <p>{details.visits.length === 0 ? "Not visited" : status && STATUS[status].label}</p>
      {details.visits.length > 0 && (
        <ol aria-label="Visits">
          {details.visits.map((v) => (
            <li key={v.visit} aria-current={v.visit === visit ? "true" : undefined}>
              {visitLabel(v)}: {v.state}
            </li>
          ))}
        </ol>
      )}
      {details.visits
        .filter((v) => v.output !== undefined)
        .map((v) => (
          <div key={v.visit}>
            <h3>Output of {visitLabel(v)}</h3>
            <pre className="output" tabIndex={0} aria-label={`Output of ${visitLabel(v)}`}>
              {v.output}
            </pre>
          </div>
        ))}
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
      {details.activity && (
        <>
          <h3>Model activity</h3>
          <pre className="output" tabIndex={0} aria-label="Model activity">
            {details.activity}
          </pre>
        </>
      )}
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
        <Measurements rows={details.measured.map((e) => ({ label: e.step, measure: e.measure }))} />
      )}
      {details.scores.length > 0 && (
        <>
          <h3>Eval scores</h3>
          <EvalScores scores={details.scores} />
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
    </section>
  );
}
