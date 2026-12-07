import type { ReactNode } from "react";

export interface ActionBarProps {
  /** Accessible name of the toolbar, for example "Workflow actions". */
  label: string;
  /** The mode's controls, left to right: pills, circles and status. */
  children: ReactNode;
  /** The open Workflow's name. With it, the bar sits top left with its buttons beside the name. */
  title?: string;
}

/** Floating buttons centred along the bottom of the content area, above the mode switch. */
export function ActionBar({ label, children, title }: ActionBarProps) {
  return (
    <div className={title ? "action-bar-anchor titled" : "action-bar-anchor"}>
      {title && <p className="workflow-title">{title}</p>}
      <div className="action-bar" role="toolbar" aria-label={label}>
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
  /** An extra class, to style one button apart from the rest. */
  className?: string;
}

/** An icon-only circle button for an ActionBar. */
export function ActionCircle({ label, icon, onClick, disabled, className = "" }: ActionCircleProps) {
  return (
    <button
      type="button"
      className={`icon-only action-circle ${className}`}
      aria-label={label}
      data-tooltip={label}
      disabled={disabled}
      onClick={onClick}
    >
      <span aria-hidden="true">{icon}</span>
    </button>
  );
}
