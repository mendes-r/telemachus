import { draggableResource } from "./editor/drag.js";
import { useInventory } from "./use-live-data.js";

export function InventoryScreen({ onAddStep }: { onAddStep?: () => void }) {
  // Live: the engine pushes a fresh Inventory when Resource files change.
  const inventory = useInventory();
  if (!inventory) return <p>Loading inventory...</p>;
  return (
    <section aria-label="Inventory">
      {onAddStep && (
        <>
          <button
            type="button"
            className="drag-item new-step"
            onClick={onAddStep}
            {...draggableResource({ kind: "step" })}
          >
            New Step
          </button>
          <p>Drag New Step, a skill or a tool onto the canvas. Drop a skill or tool on a Step to add it there.</p>
        </>
      )}
      <h3>AGENTS.md (Workspace Context)</h3>
      {inventory.agentsMd.length === 0 ? (
        <p>No AGENTS.md found in this Workspace.</p>
      ) : (
        <ul>
          {inventory.agentsMd.map((a) => (
            <li key={a.path}>
              <code>{a.path}</code>
            </li>
          ))}
        </ul>
      )}
      <h3>Skills</h3>
      {inventory.skills.length === 0 ? (
        <p>No skills found in this Workspace.</p>
      ) : (
        <ul>
          {inventory.skills.map((s) => (
            <li key={s.path}>
              <details>
                <summary className="drag-item" {...draggableResource({ kind: "skill", name: s.name })}>
                  <strong>{s.name}</strong> - {s.description} (<code>{s.path}</code>)
                </summary>
                <pre>{s.content}</pre>
              </details>
              {s.scripts.length > 0 && (
                <ul aria-label={`Skill Scripts of ${s.name}`}>
                  {s.scripts.map((script) => (
                    <li key={script.path}>
                      Skill Script <code>{script.name}</code>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <h3>MCP servers</h3>
      {inventory.mcpServers.length === 0 ? (
        <p>No MCP servers configured in this Workspace.</p>
      ) : (
        <ul>
          {inventory.mcpServers.map((s) => (
            <li key={s.name}>
              <strong>{s.name}</strong> [{s.status === "needs-setup" ? "needs setup" : s.status}] found in{" "}
              {s.locations.map((l) => l.path).join(", ")}
              {s.reason && <em> ({s.reason})</em>}
              <ul>
                {s.tools.map((t) => (
                  <li
                    key={t.name}
                    className="drag-item"
                    {...draggableResource({ kind: "tool", server: s.name, tool: t.name })}
                  >
                    <code>{t.name}</code> {t.description}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {inventory.conflicts.length > 0 && (
        <>
          <h3>Conflicts</h3>
          <ul>
            {inventory.conflicts.map((c) => (
              <li key={`${c.kind}:${c.name}`}>
                {c.kind} <strong>{c.name}</strong> is defined differently in: {c.paths.join(", ")}
              </li>
            ))}
          </ul>
        </>
      )}
      {inventory.problems.length > 0 && (
        <>
          <h3>Problems</h3>
          <ul>
            {inventory.problems.map((p) => (
              <li key={p.path}>
                <code>{p.path}</code>: {p.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
