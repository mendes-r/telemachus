import type { ComponentProps } from "react";
import type { RunModel } from "../run-model.js";
import { ApprovalControls } from "./approval-controls.js";

/** The Step Output a paused Run waits on and the decision about it, pinned above whatever is selected. */
export function PendingApproval({
  pending,
  error,
  ...controls
}: ComponentProps<typeof ApprovalControls> & {
  pending: NonNullable<RunModel["pending"]>;
  /** Why the last decision was refused. */
  error: string | null;
}) {
  return (
    <section aria-label="Pending approval" className="pinned">
      <h3>Pending approval: {pending.step}</h3>
      <pre className="output" tabIndex={0} aria-label={`Output awaiting approval from ${pending.step}`}>
        {pending.output}
      </pre>
      <ApprovalControls {...controls} />
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
