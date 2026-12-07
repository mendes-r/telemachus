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
  /** The panel's content, rendered only while the band is open. */
  panel: ReactNode;
}

/** Keep in step with --slide-ms in styles.css. */
const SLIDE_MS = 500;

export interface DockProps<Id extends string> {
  bands: DockBand<Id>[];
  /** The id of the open band, or null when every band is collapsed. The parent owns this. */
  openId: Id | null;
  onChange: (openId: Id | null) => void;
  /**
   * Keeps the width of one more closed band, empty. For a mode with a band fewer than the other, so the content starts
   * at the same place in both and the canvas does not move on a mode switch.
   */
  spareBand?: boolean;
}

/** A column of thin bands on the right. At most one is open; an open panel sits beside the content, never over it. */
export function Dock<Id extends string>({ bands, openId, onChange, spareBand }: DockProps<Id>) {
  const buttons = useRef(new Map<Id, HTMLButtonElement>());
  // A band that was just collapsed, or replaced by another, stays rendered until its slide-out ends. It is worked out
  // during render so the panel is never removed and put back.
  const [slide, setSlide] = useState<{ open: Id | null; closing: Id | null }>({ open: openId, closing: null });
  if (slide.open !== openId) setSlide({ open: openId, closing: slide.open });
  const { closing } = slide;
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => setSlide((s) => ({ ...s, closing: null })), SLIDE_MS);
    return () => clearTimeout(t);
  }, [closing]);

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
          <div key={band.id} className={`dock-band${open ? " open" : shown ? " closing" : ""}`}>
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
              <div className="dock-panel" id={panelId} role="region" aria-label={`${band.label} panel`} inert={!open}>
                {band.panel}
              </div>
            )}
          </div>
        );
      })}
      {spareBand && <div className="dock-band" aria-hidden="true" />}
    </aside>
  );
}
