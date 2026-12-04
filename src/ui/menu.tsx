import { useEffect, useRef, type ReactNode } from "react";
import { usePopover } from "./editor/use-popover.js";

/** A button that drops something down. Escape, a click outside and moving focus away close it. */
export function Menu({
  open,
  onOpenChange,
  label,
  button,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button's accessible name. */
  label: string;
  /** What the button shows. */
  button: ReactNode;
  /** What drops down. `close` shuts it and puts focus back on the button. */
  children: (close: () => void) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const popover = usePopover(open, () => onOpenChange(false));

  // Capturing, because the canvas stops pointer events from bubbling.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, onOpenChange]);

  return (
    <div
      ref={root}
      className="workflow-switcher"
      onKeyDown={popover.onKeyDown}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) onOpenChange(false);
      }}
    >
      <button
        ref={popover.button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        {button}
      </button>
      {open && <div className="workflow-menu">{children(popover.close)}</div>}
    </div>
  );
}
