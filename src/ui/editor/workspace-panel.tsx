import type { Inventory } from "../../engine/index.js";

/** The AGENTS.md files that make up the Workspace Context, and what is wrong in the Inventory, folded to a count. */
export function WorkspacePanel({ inventory }: { inventory: Inventory | null }) {
  const wrong = inventory ? inventory.conflicts.length + inventory.problems.length : 0;
  return (
    <section aria-label="Workspace" className="workspace">
      <h3>Workspace</h3>
      {!inventory ? (
        <p>Loading...</p>
      ) : inventory.agentsMd.length === 0 ? (
        <p>No AGENTS.md</p>
      ) : (
        <ul>
          {inventory.agentsMd.map((a) => (
            <li key={a.path}>
              <code>{a.path}</code>
            </li>
          ))}
        </ul>
      )}
      {inventory && wrong > 0 && (
        <details>
          <summary>
            {wrong} Inventory {wrong === 1 ? "conflict or problem" : "conflicts and problems"}
          </summary>
          <ul>
            {inventory.conflicts.map((c) => (
              <li key={`${c.kind}:${c.name}`}>
                {c.kind} <strong>{c.name}</strong> is defined differently in: {c.paths.join(", ")}
              </li>
            ))}
            {inventory.problems.map((p) => (
              <li key={`${p.path}:${p.message}`}>
                <code>{p.path}</code>: {p.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
