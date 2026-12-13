import { useEffect, useRef, useState } from "react";
import { useWorkflowTemplates } from "../use-live-data.js";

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
  /** `template` is the id of the Workflow Template chosen under Start from, if any. */
  onCreate: (name: string, template?: string) => Promise<void>;
  /** Told which Workflow Template is chosen under Start from (undefined for Blank), so the editor can draw it. */
  onPreview?: (template: string | undefined) => void;
  /** Bump to focus the name field, for example from the empty screen's New Workflow button. */
  focusNewName?: number;
}

/** The Workflows dock panel: every Workflow, then a name field and a starting point to create a new one. */
export function WorkflowList({ entries, openId, loading, onOpen, onCreate, onPreview, focusNewName = 0 }: Props) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<string | undefined>();
  const templates = useWorkflowTemplates();
  useEffect(() => onPreview?.(template), [template, onPreview]);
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
          // Without a name, a Workflow Template's own name is used.
          if (!name.trim() && !template) return;
          void onCreate(name, template).then(() => {
            setName("");
            setTemplate(undefined);
          });
        }}
      >
        <label>
          New Workflow name <input ref={nameInput} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset className="start-from">
          <legend>Start from</legend>
          <label className="start-from-choice">
            <input
              type="radio"
              name="start-from"
              checked={template === undefined}
              onChange={() => setTemplate(undefined)}
            />
            <span className="start-from-name">Blank</span>
            <small>One empty Step, to build the graph yourself.</small>
          </label>
          {templates.map((t) => (
            <label key={t.id} className="start-from-choice">
              <input type="radio" name="start-from" checked={template === t.id} onChange={() => setTemplate(t.id)} />
              <span className="start-from-name">{t.name}</span>
              <small>{t.description}</small>
            </label>
          ))}
        </fieldset>
        <button type="submit" className="primary">
          Create
        </button>
      </form>
    </div>
  );
}
