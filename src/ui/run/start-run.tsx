import { useState } from "react";
import type { WorkflowEntry } from "../../engine/index.js";
import { api, errorMessage } from "../api.js";
import type { InputValues } from "./run-mode-state.js";

/** The panel with no Run and nothing selected: Run Inputs and Start Run. */
export function StartRun({
  entry,
  values,
  onFill,
  onStarted,
}: {
  entry: WorkflowEntry;
  values: InputValues;
  onFill: (values: InputValues) => void;
  onStarted: (runId: string) => void;
}) {
  const decls = entry.workflow?.inputs ?? [];
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const inputs: Record<string, unknown> = {};
    for (const d of decls) {
      const v = values[d.name];
      if (d.type === "boolean") inputs[d.name] = v === true;
      else if (v !== undefined && v !== "") inputs[d.name] = d.type === "number" ? Number(v) : v;
    }
    try {
      const { id } = await api.runs.start(entry.id, inputs);
      setError(null);
      onStarted(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <form onSubmit={submit} aria-label="Run Inputs">
      <h3>{entry.workflow?.name}</h3>
      {decls.map((d) => (
        <p key={d.name}>
          <label>
            {d.name}
            {d.required ? " *" : ""}{" "}
            {d.type === "boolean" ? (
              <input
                type="checkbox"
                checked={values[d.name] === true}
                onChange={(e) => onFill({ ...values, [d.name]: e.target.checked })}
              />
            ) : (
              <input
                type={d.type === "number" ? "number" : "text"}
                step="any"
                required={d.required}
                value={String(values[d.name] ?? "")}
                onChange={(e) => onFill({ ...values, [d.name]: e.target.value })}
              />
            )}
          </label>
          {d.description && <small> {d.description}</small>}
        </p>
      ))}
      {error && <p role="alert">{error}</p>}
      <button type="submit">Start Run</button>
    </form>
  );
}
