import { useState } from "react";
import type { PendingApproval, RunRecord, WorkflowEntry } from "../../engine/index.js";
import { Badge } from "../badge.js";
import { Menu } from "../menu.js";
import { approvalsLabel } from "../mode-toggle.js";
import { VersionBadge } from "../version-badge.js";
import { inputsLine } from "./format-inputs.js";

const chevron = <span aria-hidden="true">▾</span>;

/** The Workflows that can be run. One that isn't valid is listed with the reason. */
export function RunWorkflowSwitcher({
  workflows,
  chosen,
  onChoose,
}: {
  workflows: WorkflowEntry[];
  chosen: string | null;
  onChoose: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      label="Workflows"
      button={
        <>
          {chosen ? "" : "Workflows "}
          {chevron}
        </>
      }
    >
      {(close) => (
        <div role="group" aria-label="Workflows">
          {workflows.length === 0 && <p>No Workflows found under .telemachus/workflows.</p>}
          <ul className="menu-list">
            {workflows.map((w) => (
              <li key={w.id}>
                {w.valid ? (
                  <button
                    type="button"
                    aria-current={w.id === chosen}
                    onClick={() => {
                      onChoose(w.id);
                      close();
                    }}
                  >
                    {w.workflow?.name ?? w.id}
                  </button>
                ) : (
                  <span>
                    {w.id} (not runnable: {w.problems?.join("; ")})
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Menu>
  );
}

/** The chosen Workflow's Run history, under the Runs of any Workflow that wait for approval. */
export function RunsMenu({
  runs,
  approvals,
  workflowId,
  openRunId,
  onOpen,
}: {
  /** Every Run, newest first. */
  runs: RunRecord[];
  approvals: PendingApproval[];
  workflowId: string | null;
  openRunId: string | null;
  onOpen: (runId: string, workflowId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const history = runs.filter((r) => r.workflowId === workflowId);
  const waiting = approvals.flatMap((a) => {
    const run = runs.find((r) => r.id === a.runId);
    return run ? [{ ...a, workflowId: run.workflowId }] : [];
  });
  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      label={approvals.length ? `Runs, ${approvalsLabel(approvals.length)}` : "Runs"}
      button={
        <>
          Runs <Badge count={approvals.length} /> {chevron}
        </>
      }
    >
      {(close) => {
        const choose = (runId: string, of: string) => {
          onOpen(runId, of);
          close();
        };
        return (
          <>
            {waiting.length > 0 && (
              <section aria-label="Pending approvals">
                <h3>Pending approvals</h3>
                <ul className="menu-list">
                  {waiting.map((a) => (
                    <li key={a.runId}>
                      <button type="button" onClick={() => choose(a.runId, a.workflowId)}>
                        {a.workflowName}: approve Step {a.step}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-label="Run history">
              <h3>Run history</h3>
              {history.length === 0 && <p>No Runs yet.</p>}
              <ul className="menu-list">
                {history.map((r) => (
                  <li key={r.id}>
                    <button type="button" aria-current={r.id === openRunId} onClick={() => choose(r.id, r.workflowId)}>
                      <span className={`status-${r.status}`}>{r.status}</span> {new Date(r.startedAt).toLocaleString()}{" "}
                      <VersionBadge run={r} /> <span className="row-line">{inputsLine(r.inputs)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        );
      }}
    </Menu>
  );
}
