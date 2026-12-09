import { useEffect, useRef, useState } from "react";

export interface WorkflowListEntry {
  id: string;
  name: string;
  valid: boolean;
}

interface Props {
  entries: WorkflowListEntry[];
  openId: string | null;
  /** The Workspace's Workflows haven't arrived yet. */
  loading?: boolean;
  onOpen: (id: string) => void;
  onCreate: (name: string) => Promise<void>;
  /** Bump to focus the name field, for example from the empty screen's New Workflow button. */
  focusNewName?: number;
}

/** The Workflows dock panel: every Workflow, then a name field to create a new one. */
export function WorkflowList({ entries, openId, loading, onOpen, onCreate, focusNewName = 0 }: Props) {
  const [name, setName] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusNewName) nameInput.current?.focus();
  }, [focusNewName]);

  return (
    <div role="group" aria-label="Workflows" className="workflow-list">
      {entries.length === 0 && (
        <p className="field-note" role="status">
          {loading ? "Loading Workflows…" : "No Workflows yet."}
        </p>
      )}
      <ul>
        {entries.map((w) => (
          <li key={w.id}>
            <button type="button" aria-current={w.id === openId} onClick={() => onOpen(w.id)}>
              {w.name}
            </button>
            {!w.valid && <small> (has problems)</small>}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void onCreate(name).then(() => setName(""));
        }}
      >
        <label>
          New Workflow name <input ref={nameInput} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="primary">
          Create
        </button>
      </form>
    </div>
  );
}
