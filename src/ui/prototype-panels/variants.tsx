// PROTOTYPE, throwaway: delete this folder, and every use of it, once a design is chosen.
// Question: where do the Guide (Builder mode) and the Run panel (Run mode) go, if not in a bar down the right side?
// Three answers for each, chosen apart: `?guide=A|B|C` and `?steps=A|B|C`. Start with `npm run prototype:panels`.
//   Guide  A  a help button that opens a card over the canvas   Steps  A  in the left band, beside the timeline
//          B  a field to ask in, above the mode switch                 B  a card that hangs from the Step on the graph
//          C  a third band of the left Dock                            C  a drawer under the graph, a column per visit
import "./panels.css";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { SidePanel } from "../side-panel.js";

/** Off in every ordinary build, so that nothing here is ever shipped. */
export const PROTOTYPE = (import.meta as { env?: Record<string, string> }).env?.VITE_PROTOTYPE_PANELS === "1";

export type Letter = "A" | "B" | "C";
type Kind = "guide" | "steps";
const LETTERS: Letter[] = ["A", "B", "C"];
const NAMES: Record<Kind, Record<Letter, string>> = {
  guide: { A: "Help button and card", B: "Ask field at the foot", C: "Band in the Dock" },
  steps: { A: "With the timeline", B: "Card on the Step", C: "Drawer under the graph" },
};

const asked = (kind: Kind): Letter => {
  const letter = new URLSearchParams(location.search).get(kind) as Letter;
  return LETTERS.includes(letter) ? letter : "A";
};
const state = {
  guide: asked("guide"),
  steps: asked("steps"),
  /** Where the left band wants the Run panel. */
  slot: null as HTMLElement | null,
};
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  Object.assign(state, next);
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useLetter = (kind: Kind): Letter | null => {
  const letter = useSyncExternalStore(subscribe, () => state[kind]);
  return PROTOTYPE ? letter : null;
};
export const setSlot = (slot: HTMLElement | null) => set({ slot });

type Panel = ComponentProps<typeof SidePanel>;

export function GuideShell(props: Panel) {
  const letter = useLetter("guide");
  const { hidden, onHidden, children } = props;
  const card = useRef<HTMLElement>(null);
  const floats = letter === "A" || letter === "B";
  useEffect(() => {
    if (!floats || hidden) return;
    card.current?.querySelector("textarea")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onHidden(true);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  if (letter === null) return <SidePanel {...props} />;
  if (letter === "C") return <div className="side-panel pp-band">{children}</div>;
  if (hidden)
    return letter === "A" ? (
      <button type="button" className="pp-help" aria-label="Ask the Guide" onClick={() => onHidden(false)}>
        ? <span>Guide</span>
      </button>
    ) : (
      <button type="button" className="pp-ask" onClick={() => onHidden(false)}>
        Ask the Guide how to do something…
      </button>
    );
  return (
    <aside
      ref={card}
      aria-label="Guide panel"
      className={`side-panel ${letter === "A" ? "pp-guide-card" : "pp-guide-foot"}`}
    >
      <header>
        <h3>Guide</h3>
        <button type="button" aria-label="Close Guide" onClick={() => onHidden(true)}>
          ×
        </button>
      </header>
      {children}
    </aside>
  );
}

/** Keeps the card by its Step as the graph is panned, zoomed and refitted. */
function useBeside(step: string | undefined) {
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!step) return;
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const node = document.querySelector(`.run-view [data-testid="step-${CSS.escape(step)}"]`);
      const view = document.querySelector(".run-view");
      const el = card.current;
      if (!node || !view || !el) return;
      const [n, v] = [node.getBoundingClientRect(), view.getBoundingClientRect()];
      const foot = window.innerHeight - 64;
      const below = foot - n.bottom - 14;
      const above = n.top - 84 - 14;
      const under = below >= Math.min(260, above);
      const room = Math.max(180, under ? below : above);
      const left = Math.max(v.left + 60, Math.min(n.left + n.width / 2 - 210, window.innerWidth - 432));
      el.style.left = `${left}px`;
      el.style.maxHeight = `${room}px`;
      el.style.top = under ? `${Math.min(n.bottom + 14, foot - 180)}px` : "";
      el.style.bottom = under ? "" : `${window.innerHeight - n.top + 14}px`;
      el.dataset.side = under ? "below" : "above";
      el.style.setProperty("--tip", `${Math.max(12, Math.min(396, n.left + n.width / 2 - left))}px`);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [step]);
  return card;
}

export function StepsShell({ step, count, ...props }: Panel & { step?: string; count: number }) {
  const letter = useLetter("steps");
  const slot = useSyncExternalStore(subscribe, () => state.slot);
  const card = useBeside(letter === "B" && !props.hidden ? step : undefined);
  const drawer = useRef<HTMLElement>(null);
  // The newest visit is the last column.
  useEffect(() => {
    const row = letter === "C" ? drawer.current?.querySelector(".side-panel-feed") : null;
    row?.scrollTo({ left: row.scrollWidth, behavior: "smooth" });
  }, [letter, count, props.hidden]);
  const { hidden, onHidden, children } = props;
  if (letter === null) return <SidePanel {...props} />;
  if (letter === "A") return slot && createPortal(<div className="side-panel pp-band">{children}</div>, slot);
  if (letter === "B")
    return (
      step &&
      !hidden && (
        <aside ref={card} aria-label="Run panel" className="side-panel pp-step-card">
          <button type="button" className="pp-close" aria-label="Hide" onClick={() => onHidden(true)}>
            ×
          </button>
          {children}
        </aside>
      )
    );
  return (
    <aside ref={drawer} aria-label="Run panel" className="side-panel pp-drawer" data-hidden={hidden || undefined}>
      <header>
        <h3>Steps</h3>
        <button type="button" onClick={() => onHidden(!hidden)}>
          {hidden ? "Show" : "Hide"}
        </button>
      </header>
      {!hidden && <div className="pp-row">{children}</div>}
    </aside>
  );
}

export function PrototypeSwitcher({ kind }: { kind: Kind }) {
  const letter = useLetter(kind);
  const go = (by: number) => {
    const next = LETTERS[(LETTERS.indexOf(letter!) + by + 3) % 3]!;
    const url = new URL(location.href);
    url.searchParams.set(kind, next);
    history.replaceState(null, "", url);
    set({ [kind]: next });
  };
  useEffect(() => {
    if (!letter) return;
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (!by || e.defaultPrevented) return;
      // The arrows move a selected Step on the canvas.
      if ((e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable], .react-flow__node")) return;
      go(by);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!letter) return null;
  return (
    <div className={`pp-switcher ${kind}`} role="group" aria-label="Prototype variants">
      <button type="button" aria-label="Previous variant" onClick={() => go(-1)}>
        ←
      </button>
      <span>
        {kind === "guide" ? "Guide" : "Steps"} {letter} ({NAMES[kind][letter]})
      </span>
      <button type="button" aria-label="Next variant" onClick={() => go(1)}>
        →
      </button>
    </div>
  );
}

/** Steps A: what the left band shows beside the timeline, the Run panel or the figures. */
export function useTab() {
  return useState<"steps" | "figures">("steps");
}
