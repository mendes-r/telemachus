import { Badge } from "./badge.js";
import { useEffect, useRef, useState, type ReactNode } from "react";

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

/** Keep in step with --slide-ms in styles.css. */
const SLIDE_MS = 180;

export interface DockProps<Id extends string> {
  bands: DockBand<Id>[];
  /** The id of the open band, or null when every band is collapsed. The parent owns this. */
  openId: Id | null;
  onChange: (openId: Id | null) => void;
}

/** A column of thin bands on the right. At most one is open; an open panel sits beside the content, never over it. */
export function Dock<Id extends string>({ bands, openId, onChange }: DockProps<Id>) {
  const buttons = useRef(new Map<Id, HTMLButtonElement>());
  // A band that was just collapsed stays rendered until its slide-out ends.
  const [closing, setClosing] = useState<Id | null>(null);
  const previous = useRef<Id | null>(openId);
  useEffect(() => {
    const was = previous.current;
    previous.current = openId;
    if (was && !openId) {
      setClosing(was);
      const t = setTimeout(() => setClosing(null), SLIDE_MS);
      return () => clearTimeout(t);
    }
    setClosing(null);
  }, [openId]);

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
        const shown = open || band.id === closing;
        const panelId = `dock-panel-${band.id}`;
        return (
          <div
            key={band.id}
            className={`dock-band${shown ? " open" : ""}${!open && shown ? " closing" : ""}`}
            data-width={shown ? (band.openWidth ?? "default") : undefined}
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
            {shown && (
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
