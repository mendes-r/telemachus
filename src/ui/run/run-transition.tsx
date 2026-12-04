import type { RunEvent } from "../../engine/index.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import { transitionLabel } from "../editor/step-box.js";
import { transitionHistory, type TransitionHistory } from "./transition-history.js";

const DECISIONS = { approved: "Approved", rejected: "Rejected" } as const;

const others = (targets: string[]) => targets.join(", ");

function Decisions({ title, items }: { title: string; items: TransitionHistory["decisions"] }) {
  return (
    <>
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p>None</p>
      ) : (
        <ul aria-label={title}>
          {items.map((d, i) => (
            <li key={i}>
              {DECISIONS[d.decision]}
              {d.comment ? `: ${d.comment}` : ""}
              {d.orTo && <small> (Transition not recorded: this one, or to {others(d.orTo)})</small>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The panel with a Transition selected: its Guard and, with a Run open, what happened at it. `events` is absent with no
 * Run.
 */
export function RunTransition({
  workflow,
  from,
  to,
  events,
}: {
  workflow: Workflow;
  from: string;
  to: string;
  events?: RunEvent[];
}) {
  const guard = workflow.transitions.find((t) => t.from === from && t.to === to)?.guard;
  const history = events && transitionHistory(events, workflow, from, to);
  const name = `Transition ${from} to ${to}`;
  return (
    <section aria-label={name}>
      <h3>
        {from} → {to}
      </h3>
      <p>{transitionLabel(guard)?.full ?? "Guard: None"}</p>
      {history && guard?.type === "operator-approval" && (
        <>
          <Decisions title="Approvals" items={history.decisions.filter((d) => d.decision === "approved")} />
          <Decisions title="Rejections" items={history.decisions.filter((d) => d.decision === "rejected")} />
        </>
      )}
      {history && guard?.type === "output-schema" && (
        <>
          <h4>Schema failures</h4>
          {history.sharedWith.length > 0 && (
            <p>
              <small>
                {from}'s Output is checked once for this Transition and to {others(history.sharedWith)}.
              </small>
            </p>
          )}
          {history.schemaFailures.length === 0 ? (
            <p>None</p>
          ) : (
            <ul aria-label="Schema failures">
              {history.schemaFailures.map((f, i) => (
                <li key={i}>
                  Attempt {f.attempt} of {f.maxAttempts}: {f.errors.join("; ")}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
