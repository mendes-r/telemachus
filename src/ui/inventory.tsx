import { useState, type ReactNode } from "react";
import type { SkillResource } from "../engine/index.js";
import { KNOWN_SKILL_LOCATIONS } from "../engine/skill-editing.js";
import { api, errorMessage } from "./api.js";
import { draggableResource } from "./editor/drag.js";
import type { Dropped } from "./editor/form-state.js";
import { useInventory } from "./use-live-data.js";
import { Notice } from "./notice.js";

/**
 * One thing to drag onto a Step: its name, with what it is in the tooltip. A skill is also clickable, to edit it
 * in the Outline; it is not a nested `<button>`, so dragging it still starts from this element, not from inside it.
 */
function Block({
  dropped,
  title,
  onClick,
  children,
}: {
  dropped: Dropped;
  title?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <li
      className="block-item"
      data-kind={dropped.kind}
      title={title}
      {...draggableResource(dropped)}
      {...(onClick ? { onClick, role: "button", tabIndex: 0 } : {})}
    >
      {children}
    </li>
  );
}

/** The default location for a new skill: the first known location the Workspace already has one in. */
function defaultLocation(skills: SkillResource[]): string {
  return KNOWN_SKILL_LOCATIONS.find((loc) => skills.some((s) => s.location === loc)) ?? ".agents/skills";
}

/** The inline "New skill" control under Skills in the Inventory. */
function NewSkill({ skills, onCreated }: { skills: SkillResource[]; onCreated: (skill: SkillResource) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState(() => defaultLocation(skills));
  const [error, setError] = useState<string | null>(null);

  if (!open)
    return (
      <button type="button" className="new-skill" onClick={() => setOpen(true)}>
        New skill
      </button>
    );

  async function create() {
    setError(null);
    try {
      const skill = await api.skills.create({ name, description, location });
      setOpen(false);
      setName("");
      setDescription("");
      onCreated(skill);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <form
      className="new-skill-form"
      aria-label="New skill"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <p>
        <label>
          Name <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
      </p>
      <p>
        <label>
          Description <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </p>
      <p>
        <label>
          Location
          <select value={location} onChange={(e) => setLocation(e.target.value)}>
            {KNOWN_SKILL_LOCATIONS.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </label>
      </p>
      {error && <Notice level="error">{error}</Notice>}
      <p className="skill-actions">
        <button type="submit" className="primary">
          Create
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </p>
    </form>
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
export function InventoryScreen({
  onAddStep,
  onSkillClick,
  onSkillCreated,
}: {
  onAddStep?: () => void;
  /** Opens a skill in the Outline for editing. Absent means skills can only be dragged, not clicked open. */
  onSkillClick?: (skill: SkillResource) => void;
  onSkillCreated?: (skill: SkillResource) => void;
}) {
  // Live: the engine pushes a fresh Inventory when Resource files change.
  const inventory = useInventory();
  if (!inventory) return <p>Loading Inventory…</p>;
  const warnings = [
    ...inventory.conflicts.map(
      (c) => `${c.kind === "skill" ? "Skill" : "MCP server"} ${c.name} is defined differently in ${c.paths.join(", ")}`,
    ),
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
          <Block
            key={s.path}
            dropped={{ kind: "skill", name: s.name }}
            title={s.description}
            onClick={onSkillClick ? () => onSkillClick(s) : undefined}
          >
            {s.name}
          </Block>
        ))}
      </Group>
      {onSkillCreated && <NewSkill skills={inventory.skills} onCreated={onSkillCreated} />}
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
            <h3>
              {s.name} <small>({s.status === "needs-setup" ? "needs setup" : s.status})</small>
            </h3>
            {s.reason && <p className="field-note">{s.reason}</p>}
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
