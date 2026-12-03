import type { ReactNode } from "react";
import { BarModeToggle } from "./mode-toggle.js";

export interface ActionBarProps {
  /** Accessible name of the toolbar, for example "Workflow actions". */
  label: string;
  /** The mode's controls, left to right: pills, circles and status. */
  children: ReactNode;
}

/** A floating bar centred along the bottom of the content area, filled with the mode's frame colour. */
export function ActionBar({ label, children }: ActionBarProps) {
  return (
    <div className="action-bar-anchor">
      <div className="action-bar" role="toolbar" aria-label={label}>
        <BarModeToggle />
        {children}
      </div>
    </div>
  );
}

export interface ActionCircleProps {
  /** The accessible name, also shown as a tooltip on hover and keyboard focus. */
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

/** An icon-only circle button for an ActionBar. */
export function ActionCircle({ label, icon, onClick, disabled }: ActionCircleProps) {
  return (
    <button
      type="button"
      className="icon-only action-circle"
      aria-label={label}
      data-tooltip={label}
      disabled={disabled}
      onClick={onClick}
    >
      <span aria-hidden="true">{icon}</span>
    </button>
  );
}
