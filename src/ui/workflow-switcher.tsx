/**
 * The Workflow switcher: the open Workflow, as the first segment of the mode switch, and the palette it opens to open
 * or create a Workflow. It is the one place to choose a Workflow, in every mode.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { WorkflowEntry } from "../engine/index.js";
import { GraphPreview } from "./editor/graph-preview.js";
import { useWorkflowTemplates } from "./use-live-data.js";

/* Anything may open the palette, for example the empty canvas: the app renders the switcher once. */
const openers = new Set<(create: boolean) => void>();
/** Opens the Workflow switcher's palette; with `create`, on the form for a new Workflow. */
export const openWorkflowSwitcher = ({ create = false } = {}) => openers.forEach((open) => open(create));

const chosenListeners = new Set<(id: string) => void>();
/**
 * Calls `listener` whenever a Workflow is chosen in the switcher, the open one included, so a mode can go back to the
 * Workflow itself: Run mode from a Run, Benchmark mode to its overview. Returns the unsubscribe.
 */
export function onWorkflowChosen(listener: (id: string) => void) {
  chosenListeners.add(listener);
  return () => void chosenListeners.delete(listener);
}
const announceChosen = (id: string) => chosenListeners.forEach((listener) => listener(id));

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const SHORTCUT = isMac ? "⌘K" : "Ctrl+K";

const nameOf = (w: WorkflowEntry | undefined) => w?.workflow?.name ?? w?.id ?? "";

type Row = { kind: "workflow"; entry: WorkflowEntry } | { kind: "create" };
/** What waits for the Designer to agree to drop unsaved edits. */
type Pending = { verb: "Opening" | "Creating"; what: string; run(): void };

export function WorkflowSwitcher({
  workflows,
  loaded,
  openId,
  dirty,
  onOpen,
  onCreate,
}: {
  workflows: WorkflowEntry[];
  /** The Workspace's Workflows have arrived. */
  loaded: boolean;
  openId: string | null;
  /** The open Workflow has edits that are not saved: opening or creating another drops them. */
  dirty: boolean;
  onOpen(id: string): void;
  /** Creates a Workflow, saved at once. `template` is the Workflow Template it starts from, if any. */
  onCreate(name: string, template?: string): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<string | undefined>();
  const [pending, setPending] = useState<Pending | null>(null);
  const templates = useWorkflowTemplates();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const ids = useId();

  const show = (create: boolean) => {
    setOpen(true);
    setCreating(create);
    setQuery("");
    setActive(0);
    setPending(null);
  };
  const close = () => {
    setOpen(false);
    setPending(null);
    trigger.current?.focus();
  };

  useEffect(() => {
    openers.add(show);
    return () => void openers.delete(show);
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      if (open) close();
      else show(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const current = workflows.find((w) => w.id === openId);
  const q = query.trim().toLowerCase();
  const matches = workflows.filter((w) => nameOf(w).toLowerCase().includes(q));
  const taken = workflows.some((w) => nameOf(w).toLowerCase() === q);
  const rows: Row[] = [
    ...matches.map((entry) => ({ kind: "workflow" as const, entry })),
    ...(taken ? [] : [{ kind: "create" as const }]),
  ];
  const chosen = Math.min(active, rows.length - 1);
  const optionId = (i: number) => `${ids}-option-${i}`;

  /** Runs `action` now, or once the Designer agrees to drop the unsaved edits. */
  const guarded = (verb: Pending["verb"], what: string, action: () => void) =>
    dirty ? setPending({ verb, what, run: action }) : action();

  const pick = (row: Row | undefined) => {
    if (!row) return;
    if (row.kind === "create") {
      setName(query.trim());
      setTemplate(undefined);
      setCreating(true);
    } else if (row.entry.id === openId) {
      announceChosen(row.entry.id);
      close();
    } else
      guarded("Opening", nameOf(row.entry), () => {
        onOpen(row.entry.id);
        announceChosen(row.entry.id);
        close();
      });
  };

  const onQueryKey = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((chosen + step + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(rows[chosen]);
    }
  };

  // Esc steps back (from the form to the list) and then closes; Tab stays in the palette while it is open.
  const onDialogKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.nativeEvent.stopImmediatePropagation();
      if (pending) setPending(null);
      else if (creating && workflows.length > 0) setCreating(false);
      else close();
    } else if (e.key === "Tab") {
      const focusable = [
        ...(dialog.current?.querySelectorAll<HTMLElement>("input, button, select, [href]") ?? []),
      ].filter((el) => !el.hasAttribute("disabled"));
      const [first, last] = [focusable[0], focusable.at(-1)];
      const wrapTo = e.shiftKey
        ? document.activeElement === first
          ? last
          : null
        : document.activeElement === last
          ? first
          : null;
      if (wrapTo) {
        e.preventDefault();
        wrapTo.focus();
      }
    }
  };

  const create = () => {
    // Without a name, a Workflow Template's own name is used.
    if (!name.trim() && !template) return;
    guarded("Creating", name.trim() || "a new Workflow", () => {
      void onCreate(name, template).then(() => {
        setName("");
        setTemplate(undefined);
        close();
      });
    });
  };
  const preview = templates.find((t) => t.id === template);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="workflow-switcher"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Open or create a Workflow (${SHORTCUT})`}
        onClick={() => (open ? close() : show(false))}
      >
        <span className="workflow-switcher-name">{current ? nameOf(current) : "Open a Workflow"}</span>
        {dirty && <span className="workflow-switcher-unsaved" title="Unsaved changes" aria-label="Unsaved changes" />}
        {current && !current.valid && <small className="workflow-switcher-problems">has problems</small>}
        <kbd aria-hidden="true">{SHORTCUT}</kbd>
      </button>
      {open && (
        <div className="workflow-palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label={creating ? "New Workflow" : "Workflows"}
            className="workflow-palette"
            onKeyDown={onDialogKey}
          >
            {pending ? (
              <div role="alertdialog" aria-label="Discard unsaved changes" className="workflow-palette-confirm">
                <p>
                  {nameOf(current)} has unsaved changes. {pending.verb} {pending.what} discards them. Save them in
                  Builder mode first to keep them.
                </p>
                <div className="workflow-palette-actions">
                  <button type="button" autoFocus onClick={() => setPending(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      const { run } = pending;
                      setPending(null);
                      run();
                    }}
                  >
                    Discard and {pending.verb === "Opening" ? "open" : "create"}
                  </button>
                </div>
              </div>
            ) : creating ? (
              <form
                className="workflow-palette-create"
                onSubmit={(e) => {
                  e.preventDefault();
                  create();
                }}
              >
                <div className="workflow-palette-fields">
                  <label className="block">
                    New Workflow name
                    <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <fieldset className="start-from">
                    <legend>Start from</legend>
                    <label className="start-from-choice">
                      <input
                        type="radio"
                        name={`${ids}-start-from`}
                        checked={template === undefined}
                        onChange={() => setTemplate(undefined)}
                      />
                      <span className="start-from-name">Blank</span>
                      <small>One empty Step, to build the graph yourself.</small>
                    </label>
                    {templates.map((t) => (
                      <label key={t.id} className="start-from-choice">
                        <input
                          type="radio"
                          name={`${ids}-start-from`}
                          checked={template === t.id}
                          onChange={() => setTemplate(t.id)}
                        />
                        <span className="start-from-name">{t.name}</span>
                        <small>{t.description}</small>
                      </label>
                    ))}
                  </fieldset>
                </div>
                <div className="workflow-palette-preview" aria-hidden="true">
                  {preview ? <GraphPreview workflow={preview.workflow} /> : <span>One empty Step</span>}
                </div>
                <div className="workflow-palette-actions">
                  {workflows.length > 0 && (
                    <button type="button" onClick={() => setCreating(false)}>
                      Back
                    </button>
                  )}
                  <button type="submit" className="primary" disabled={!name.trim() && !template}>
                    Create
                  </button>
                </div>
              </form>
            ) : (
              <>
                <input
                  autoFocus
                  className="workflow-palette-query"
                  role="combobox"
                  aria-label="Find a Workflow"
                  aria-expanded="true"
                  aria-controls={`${ids}-list`}
                  aria-autocomplete="list"
                  aria-activedescendant={rows.length ? optionId(chosen) : undefined}
                  placeholder="Open or create a Workflow"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onQueryKey}
                />
                {!loaded && (
                  <p className="field-note" role="status">
                    Loading Workflows…
                  </p>
                )}
                {loaded && matches.length === 0 && (
                  <p className="field-note" role="status">
                    {workflows.length === 0 ? "No Workflows yet." : "No Workflow has that name."}
                  </p>
                )}
                <ul id={`${ids}-list`} role="listbox" aria-label="Workflows">
                  {rows.map((row, i) => (
                    <li
                      key={row.kind === "create" ? "+create" : row.entry.id}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === chosen}
                      className={row.kind === "create" ? "workflow-palette-new" : undefined}
                      onMouseMove={() => i !== chosen && setActive(i)}
                      onClick={() => pick(row)}
                    >
                      {row.kind === "create" ? (
                        query.trim() ? (
                          `Create “${query.trim()}”`
                        ) : (
                          "Create a new Workflow"
                        )
                      ) : (
                        <>
                          <span>{nameOf(row.entry)}</span>
                          <small>
                            {[row.entry.id === openId && "open", !row.entry.valid && "has problems"]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="workflow-palette-hint" aria-hidden="true">
                  ↑↓ to choose · Enter to open · Esc to close
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
