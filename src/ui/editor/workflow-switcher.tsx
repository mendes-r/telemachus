import { useEffect, useRef } from "react";
import { usePopover } from "./use-popover.js";
import { WorkflowList, type WorkflowListProps } from "./workflow-list.js";

/** "new" opens the list with the name field focused. */
export type SwitcherState = "closed" | "list" | "new";

/** The button beside the Workflow name that drops down every Workflow and the form to create one. */
export function WorkflowSwitcher({
  state,
  onState,
  entries,
  openId,
  onOpen,
  onCreate,
}: Omit<WorkflowListProps, "focusNewName"> & { state: SwitcherState; onState: (next: SwitcherState) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const open = state !== "closed";
  const { button, close, onKeyDown } = usePopover(open, () => onState("closed"));

  // Capturing, because the canvas stops pointer events from bubbling.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) onState("closed");
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, onState]);

  return (
    <div
      ref={root}
      className="workflow-switcher"
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) onState("closed");
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label="Workflows"
        aria-expanded={open}
        onClick={() => onState(open ? "closed" : "list")}
      >
        {openId ? "" : "Workflows "}
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="workflow-menu">
          <WorkflowList
            entries={entries}
            openId={openId}
            onOpen={(id) => {
              onOpen(id);
              close();
            }}
            onCreate={async (name) => {
              await onCreate(name);
              close();
            }}
            focusNewName={state === "new"}
          />
        </div>
      )}
    </div>
  );
}
