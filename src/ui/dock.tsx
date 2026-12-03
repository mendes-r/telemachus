import { Badge } from "./badge.js";
import { useEffect, useRef, type ReactNode } from "react";

export interface DockBand<Id extends string = string> {
  id: Id;
  label: string;
  icon: ReactNode;
  /** A count shown on the band, for example pending approvals. Hidden when 0 or absent. */
  badge?: number;
  /** Accessible label for the badge, for example "2 pending approvals". Defaults to the count. */
  badgeLabel?: string;
  /** Width of the open panel: "default" (about 360px) or "wide" (about half the window). */
  openWidth?: "default" | "wide";
  /** The panel's content, rendered only while the band is open. */
  panel: ReactNode;
}

export interface DockProps<Id extends string> {
  bands: DockBand<Id>[];
  /** The id of the open band, or null when every band is collapsed. The parent owns this. */
  openId: Id | null;
  onChange: (openId: Id | null) => void;
}

/** A column of thin bands on the right. At most one is open; an open panel sits beside the content, never over it. */
export function Dock<Id extends string>({ bands, openId, onChange }: DockProps<Id>) {
  const buttons = useRef(new Map<Id, HTMLButtonElement>());

  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      // A popup inside the content (the Workflow switcher, a confirmation) handles its own Esc and calls preventDefault.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      onChange(null);
      buttons.current.get(openId)?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openId, onChange]);

  return (
    <aside className="dock" aria-label="Dock">
      {bands.map((band) => {
        const open = band.id === openId;
        const panelId = `dock-panel-${band.id}`;
        return (
          <div
            key={band.id}
            className={`dock-band${open ? " open" : ""}`}
            data-width={open ? (band.openWidth ?? "default") : undefined}
          >
            <button
              type="button"
              className="dock-band-button"
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              ref={(el) => {
                if (el) buttons.current.set(band.id, el);
                else buttons.current.delete(band.id);
              }}
              onClick={() => onChange(open ? null : band.id)}
            >
              <span className="dock-band-icon" aria-hidden="true">
                {band.icon}
              </span>
              <span className="dock-band-label">{band.label}</span>
              <Badge count={band.badge ?? 0} label={band.badgeLabel} />
            </button>
            {open && (
              <div className="dock-panel" id={panelId} role="region" aria-label={`${band.label} panel`}>
                {band.panel}
              </div>
            )}
          </div>
        );
      })}
    </aside>
  );
}
