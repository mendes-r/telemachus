import { useEffect, useRef, useState } from "react";
import type { WorkflowTemplate } from "../../engine/index.js";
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
  /** Bump to focus the name field, for example from the empty screen's New Workflow button. */
  focusNewName?: number;
}

const BOX = { width: 80, height: 28 };

/** A small drawing of a Workflow Template's graph: its Steps where its layout puts them, and its Transitions. */
function GraphPreview({ workflow }: { workflow: WorkflowTemplate["workflow"] }) {
  const at = (id: string, i: number) => workflow.layout?.[id] ?? { x: i * 140, y: 0 };
  const spots = new Map(workflow.steps.map((s, i) => [s.id, at(s.id, i)]));
  const xs = [...spots.values()].map((p) => p.x);
  const ys = [...spots.values()].map((p) => p.y);
  const [minX, minY] = [Math.min(...xs) - 6, Math.min(...ys) - 6];
  const [w, h] = [Math.max(...xs) + BOX.width + 6 - minX, Math.max(...ys) + BOX.height + 6 - minY];
  return (
    <svg aria-hidden="true" className="template-preview" viewBox={`${minX} ${minY} ${w} ${h}`} width="100%">
      {workflow.transitions.map((t, i) => {
        const [a, b] = [spots.get(t.from), spots.get(t.to)];
        if (!a || !b) return null;
        const back = b.x < a.x;
        const [x1, x2] = back ? [a.x, b.x + BOX.width] : [a.x + BOX.width, b.x];
        const dy = back ? 8 : 0;
        return (
          <line
            key={i}
            x1={x1}
            y1={a.y + BOX.height / 2 + dy}
            x2={x2}
            y2={b.y + BOX.height / 2 + dy}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray={back ? "4 3" : undefined}
          />
        );
      })}
      {workflow.steps.map((s) => {
        const p = spots.get(s.id)!;
        return (
          <g key={s.id}>
            <rect x={p.x} y={p.y} width={BOX.width} height={BOX.height} rx="4" fill="none" stroke="currentColor" />
            <text
              x={p.x + BOX.width / 2}
              y={p.y + BOX.height / 2 + 4}
              textAnchor="middle"
              fontSize="11"
              fill="currentColor"
            >
              {s.id}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** The Workflows dock panel: every Workflow, then a name field and a starting point to create a new one. */
export function WorkflowList({ entries, openId, loading, onOpen, onCreate, focusNewName = 0 }: Props) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("");
  const templates = useWorkflowTemplates();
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
          void onCreate(name, template || undefined).then(() => {
            setName("");
            setTemplate("");
          });
        }}
      >
        <label>
          New Workflow name <input ref={nameInput} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset className="start-from">
          <legend>Start from</legend>
          <label className="start-from-choice">
            <input type="radio" name="start-from" checked={template === ""} onChange={() => setTemplate("")} />
            <span className="start-from-name">Blank</span>
            <small>One empty Step, to build the graph yourself.</small>
          </label>
          {templates.map((t) => (
            <label key={t.id} className="start-from-choice">
              <input type="radio" name="start-from" checked={template === t.id} onChange={() => setTemplate(t.id)} />
              <span className="start-from-name">{t.name}</span>
              <small>{t.description}</small>
              <GraphPreview workflow={t.workflow} />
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
