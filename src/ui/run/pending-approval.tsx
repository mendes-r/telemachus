import type { RunModel } from "../run-model.js";

/** The Step Output a paused Run waits on, above whatever is selected. */
export function PendingApproval({ pending }: { pending: NonNullable<RunModel["pending"]> }) {
  return (
    <section aria-label="Pending approval">
      <h3>Pending approval: {pending.step}</h3>
      <pre className="output" tabIndex={0} aria-label={`Output awaiting approval from ${pending.step}`}>
        {pending.output}
      </pre>
    </section>
  );
}
