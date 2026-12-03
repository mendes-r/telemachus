import { useEffect, useRef, useState } from "react";

export interface SwitcherEntry {
  id: string;
  name: string;
  valid: boolean;
}

interface Props {
  entries: SwitcherEntry[];
  openId: string | null;
  onOpen: (id: string) => void;
  onCreate: (name: string) => Promise<void>;
  /** Bump to open the switcher with the name field focused. */
  focusNewName?: number;
}

/** A pill that opens upward and lists every Workflow, ending with a name field to create a new one. */
export function WorkflowSwitcher({ entries, openId, onOpen, onCreate, focusNewName = 0 }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusNewName) return;
    setExpanded(true);
    // The field mounts once expanded.
    setTimeout(() => nameInput.current?.focus(), 0);
  }, [focusNewName]);
  const current = entries.find((e) => e.id === openId);

  const close = () => setExpanded(false);

  return (
    <div
      className="switcher"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !expanded) return;
        // Close only the switcher: the Dock ignores an Esc that was handled here.
        e.preventDefault();
        close();
      }}
    >
      <button
        type="button"
        className="switcher-pill"
        aria-expanded={expanded}
        aria-haspopup="true"
        onClick={() => setExpanded((v) => !v)}
      >
        {current?.name ?? "Workflows"}
      </button>
      {expanded && (
        <div className="switcher-popup" role="group" aria-label="Workflows">
          <ul>
            {entries.map((w) => (
              <li key={w.id}>
                <button
                  type="button"
                  aria-current={w.id === openId}
                  onClick={() => {
                    onOpen(w.id);
                    close();
                  }}
                >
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
              void onCreate(name).then(() => {
                setName("");
                close();
              });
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
      )}
    </div>
  );
}
