/** The Workflows band of Run and Benchmark mode: the one Workflow selection, shared by every mode. */
import { useState } from "react";
import type { WorkflowEntry } from "../engine/index.js";

export function WorkflowsBand({
  workflows,
  loaded,
  openId,
  dirty = false,
  onOpen,
}: {
  workflows: WorkflowEntry[];
  /** The Workspace's Workflows have arrived. */
  loaded: boolean;
  openId: string | null;
  /** The open Workflow has edits that are not saved: opening another one drops them. */
  dirty?: boolean;
  onOpen(id: string): void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const nameOf = (id: string | null) => {
    const w = workflows.find((entry) => entry.id === id);
    return w?.workflow?.name ?? id;
  };
  return (
    <div className="workflow-list">
      {workflows.length === 0 && (
        <p className="field-note" role="status">
          {loaded ? "No Workflows yet. Create one in Builder mode." : "Loading Workflows…"}
        </p>
      )}
      <ul>
        {/* A Workflow with problems is listed and shown too, so the Operator sees what to fix. */}
        {workflows.map((w) => (
          <li key={w.id}>
            <button
              aria-current={w.id === openId}
              onClick={() => (dirty && w.id !== openId ? setConfirming(w.id) : onOpen(w.id))}
            >
              {w.workflow?.name ?? w.id}
              {!w.valid && <small> (has problems)</small>}
            </button>
          </li>
        ))}
      </ul>
      {confirming && (
        <div role="alertdialog" aria-label="Discard unsaved changes" className="discard-confirm">
          <p>
            {nameOf(openId)} has unsaved changes. Opening {nameOf(confirming)} discards them. Save them in Builder mode
            first to keep them.
          </p>
          <button
            type="button"
            className="danger"
            onClick={() => {
              onOpen(confirming);
              setConfirming(null);
            }}
          >
            Discard and open
          </button>
          <button type="button" autoFocus onClick={() => setConfirming(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
