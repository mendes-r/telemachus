import { useState } from "react";

export interface WorkflowListEntry {
  id: string;
  name: string;
  valid: boolean;
}

export interface WorkflowListProps {
  entries: WorkflowListEntry[];
  openId: string | null;
  onOpen: (id: string) => void;
  onCreate: (name: string) => Promise<void>;
  /** Focus the name field on opening, for example from the empty screen's New Workflow button. */
  focusNewName?: boolean;
}

/** The switcher's content: every Workflow, then a name field to create a new one. */
export function WorkflowList({ entries, openId, onOpen, onCreate, focusNewName = false }: WorkflowListProps) {
  const [name, setName] = useState("");

  return (
    <div role="group" aria-label="Workflows" className="workflow-list">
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
          New Workflow name <input autoFocus={focusNewName} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="primary">
          Create
        </button>
      </form>
    </div>
  );
}
