import { Badge } from "./badge.js";
import type { BandSize } from "./band-size.js";
import { fitGraph } from "./fit-graph.js";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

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
  /** How much room the bands take. The parent owns this too, as what a band shows can depend on it. */
  size: BandSize;
}

const MIN_WIDTH = 280;
/** What the graph always keeps, unless the band takes the full width. In step with --band-max in styles.css. */
const GRAPH_ROOM = 260;
/** An edge dropped this near the right of the window gives the band the full width. */
const FULL_WITHIN = 160;
/** How far the edge moves with an arrow key. */
const KEY_STEP = 40;
/** A pointer that moved less than this was clicking, not dragging. */
const DRAG_FROM = 4;

const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth - GRAPH_ROOM);
const within = (width: number) => Math.min(Math.max(width, MIN_WIDTH), maxWidth());

/** The right edge of the open band: dragged to size it, dragged to the end or double-clicked for the full width. */
function BandEdge({
  label,
  full,
  width,
  onFull,
  onWidth,
  onDragging,
}: {
  label: string;
  full: boolean;
  /** Absent while the band has the width it is designed for. */
  width?: number;
  onFull: (full: boolean) => void;
  onWidth: (width: number | undefined) => void;
  onDragging: (dragging: boolean) => void;
}) {
  const from = useRef<{ x: number; width?: number; dragging: boolean } | null>(null);
  const bandOf = (edge: HTMLElement) => edge.parentElement!.getBoundingClientRect();
  const move = (e: PointerEvent<HTMLElement>) => {
    const start = from.current;
    if (!start || (!start.dragging && Math.abs(e.clientX - start.x) < DRAG_FROM)) return;
    if (!start.dragging) onDragging(true);
    start.dragging = true;
    const toEnd = e.clientX > window.innerWidth - FULL_WITHIN;
    if (toEnd !== full) onFull(toEnd);
    // At the end, the width it had before is what it goes back to, not one it passed on the way.
    onWidth(toEnd ? start.width : within(e.clientX - bandOf(e.currentTarget).left));
  };
  const drop = () => {
    if (from.current?.dragging) onDragging(false);
    from.current = null;
  };
  const press = (e: ReactKeyboardEvent<HTMLElement>) => {
    const by = e.key === "ArrowLeft" ? -KEY_STEP : e.key === "ArrowRight" ? KEY_STEP : 0;
    if (e.key === "Enter") onFull(!full);
    else if (!by || (full && by > 0)) return;
    else {
      const next = (full ? maxWidth() + KEY_STEP : bandOf(e.currentTarget).width) + by;
      onFull(next > maxWidth());
      if (next <= maxWidth()) onWidth(within(next));
    }
    e.preventDefault();
  };
  return (
    <div
      className="dock-band-edge"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Width of ${label}`}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={window.innerWidth}
      aria-valuenow={full ? window.innerWidth : (width ?? MIN_WIDTH)}
      aria-valuetext={full ? "Full width" : width ? `${width} pixels` : "Usual width"}
      title="Drag to resize. Double-click for the full width, and again to go back."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, width, dragging: false };
      }}
      onPointerMove={move}
      onPointerUp={drop}
      onLostPointerCapture={drop}
      onDoubleClick={() => onFull(!full)}
      onKeyDown={press}
    />
  );
}

/**
 * A column of thin bands on the left. At most one is open. Its panel sits beside the content, as wide as its edge is
 * dragged, or over it at the full width.
 */
export function Dock<Id extends string>({ bands, openId, onChange, size }: DockProps<Id>) {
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

  const [dragging, setDragging] = useState(false);
  // The graph is fitted to the room it is left with, once the edge is let go. At the full width it is out of view, and
  // is left as it was.
  const width = openId ? size.widthOf(openId) : undefined;
  const fitted = useRef(width);
  useEffect(() => {
    if (dragging || size.full || fitted.current === width) return;
    fitted.current = width;
    fitGraph();
  }, [dragging, size.full, width]);

  return (
    <aside className={`dock${size.full ? " full" : ""}${dragging ? " dragging" : ""}`} aria-label="Dock">
      {bands.map((band) => {
        const open = band.id === openId;
        const shown = open || band.id === closing;
        const bandWidth = size.widthOf(band.id);
        const panelId = `dock-panel-${band.id}`;
        return (
          <div
            key={band.id}
            className={`dock-band${open ? " open" : shown ? " closing" : ""}${bandWidth ? " sized" : ""}`}
            style={bandWidth ? ({ "--band-width": `${bandWidth}px` } as CSSProperties) : undefined}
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
              <div className="dock-panel" id={panelId} role="region" aria-label={`${band.label} panel`} inert={!open}>
                {band.panel}
              </div>
            )}
            {open && (
              <BandEdge
                label={band.label}
                full={size.full}
                width={bandWidth}
                onFull={size.setFull}
                onWidth={(next) => size.setWidth(band.id, next)}
                onDragging={setDragging}
              />
            )}
          </div>
        );
      })}
    </aside>
  );
}
