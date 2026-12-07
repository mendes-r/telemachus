import type { ReactNode } from "react";
import { draggableResource } from "./editor/drag.js";
import type { Dropped } from "./editor/form-state.js";
import { useInventory } from "./use-live-data.js";

/** One thing to drag onto a Step: its name, with what it is in the tooltip. */
function Block({ dropped, title, children }: { dropped: Dropped; title?: string; children: ReactNode }) {
  return (
    <li className="block-item" data-kind={dropped.kind} title={title} {...draggableResource(dropped)}>
      {children}
    </li>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="block-group" open>
      <summary>
        <h3>{label}</h3>
      </summary>
      <ul className="block-grid" aria-label={label}>
        {children}
      </ul>
    </details>
  );
}

/** The Inventory: blocks to drag onto the canvas or onto a Step. */
export function InventoryScreen({ onAddStep }: { onAddStep?: () => void }) {
  // Live: the engine pushes a fresh Inventory when Resource files change.
  const inventory = useInventory();
  if (!inventory) return <p>Loading inventory...</p>;
  const warnings = [
    ...inventory.conflicts.map((c) => `${c.kind} ${c.name} is defined differently in ${c.paths.join(", ")}`),
    ...inventory.problems.map((p) => `${p.path}: ${p.message}`),
  ];
  return (
    <section aria-label="Inventory" className="inventory">
      {onAddStep && (
        <button
          type="button"
          className="block-item new-step"
          title="Click, or drag onto the canvas"
          onClick={onAddStep}
          {...draggableResource({ kind: "step" })}
        >
          New Step
        </button>
      )}
      <Group label="Skills">
        {inventory.skills.length === 0 && <li className="none">None</li>}
        {inventory.skills.map((s) => (
          <Block key={s.path} dropped={{ kind: "skill", name: s.name }} title={s.description}>
            {s.name}
          </Block>
        ))}
      </Group>
      <Group label="Built-in tools">
        <Block dropped={{ kind: "files", write: false }} title="Read and search files in the Run's worktree">
          Files: read
        </Block>
        <Block
          dropped={{ kind: "files", write: true }}
          title="Read, search, write and edit files in the Run's worktree"
        >
          Files: read & write
        </Block>
        <Block dropped={{ kind: "shell" }} title="Run commands in the Run's worktree">
          Shell
        </Block>
      </Group>
      {inventory.mcpServers.map((s) =>
        s.status === "available" ? (
          <Group key={s.name} label={s.name}>
            {s.tools.length === 0 && <li className="none">No tools</li>}
            {s.tools.map((t) => (
              <Block key={t.name} dropped={{ kind: "tool", server: s.name, tool: t.name }} title={t.description}>
                {t.name}
              </Block>
            ))}
          </Group>
        ) : (
          <section key={s.name} className="block-group unavailable" aria-label={s.name}>
            <h3 title={s.reason}>
              {s.name} <small>({s.status === "needs-setup" ? "needs setup" : s.status})</small>
            </h3>
          </section>
        ),
      )}
      {warnings.length > 0 && (
        <ul className="inventory-warnings" aria-label="Inventory warnings">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
