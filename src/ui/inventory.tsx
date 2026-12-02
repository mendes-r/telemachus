import { useEffect, useState } from "react";
import type { Inventory as InventoryData } from "./types.js";

export function InventoryScreen() {
  const [inventory, setInventory] = useState<InventoryData | null>(null);
  useEffect(() => {
    fetch("/api/inventory")
      .then((r) => r.json())
      .then(setInventory);
    // Live refresh: the engine pushes a fresh Inventory when Resource files change.
    const events = new EventSource("/api/inventory/events");
    events.addEventListener("inventory", (e) => setInventory(JSON.parse((e as MessageEvent<string>).data)));
    return () => events.close();
  }, []);
  if (!inventory) return <p>Loading inventory...</p>;
  return (
    <section aria-label="Inventory">
      <h2>Inventory</h2>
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
                <summary>
                  <strong>{s.name}</strong> - {s.description} (<code>{s.path}</code>)
                </summary>
                <pre>{s.content}</pre>
              </details>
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
                  <li key={t.name}>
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
