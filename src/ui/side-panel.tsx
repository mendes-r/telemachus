import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

const MIN_WIDTH = 240;
/** As wide as it can get without reaching the mode switch in the middle of the window. */
const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth / 2 - 150);
const clamp = (width: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, width)));

/** A panel's width, which is dragged and the browser remembers. */
function usePanelWidth(key: string, fallback = MIN_WIDTH) {
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(key)) || fallback));
  const set = (next: number) => {
    setWidth(clamp(next));
    localStorage.setItem(key, String(clamp(next)));
  };
  return [width, set] as const;
}

/** The panel's left edge: drag it, or use the arrow keys, to widen or narrow the panel. */
function ResizeHandle({ name, width, onResize }: { name: string; width: number; onResize: (width: number) => void }) {
  return (
    <div
      className="side-panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${name}`}
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={Math.round(maxWidth())}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onResize(window.innerWidth - e.clientX);
      }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? 20 : e.key === "ArrowRight" ? -20 : 0;
        if (!step) return;
        e.preventDefault();
        onResize(width + step);
      }}
    />
  );
}

/** Keeps a panel's feed at its newest text until the reader scrolls away from it. */
export function useFollow() {
  const [following, setFollowing] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && following) el.scrollTop = el.scrollHeight;
  });
  const onScroll = () => {
    const el = ref.current;
    if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  return { ref, following, setFollowing, onScroll };
}

/** A panel down the right side of the window: resizable, and hidden to a thin strip that brings it back. */
export function SidePanel({
  name,
  title,
  widthKey,
  defaultWidth,
  hidden,
  onHidden,
  children,
}: {
  /** What the panel is called, for its controls: "Run panel". */
  name: string;
  /** The heading at its top, and the label of the strip when hidden. */
  title: string;
  /** Where the browser remembers its width. */
  widthKey: string;
  /** Its width until it is dragged. */
  defaultWidth?: number;
  hidden: boolean;
  onHidden: (hidden: boolean) => void;
  children: ReactNode;
}) {
  const [width, setWidth] = usePanelWidth(widthKey, defaultWidth);
  if (hidden)
    return (
      <aside aria-label={name} className="side-panel hidden">
        <button type="button" aria-label={`Show ${name}`} onClick={() => onHidden(false)}>
          {title}
        </button>
      </aside>
    );
  return (
    <aside aria-label={name} className="side-panel" style={{ width }}>
      <ResizeHandle name={name} width={width} onResize={setWidth} />
      <header>
        <h3>{title}</h3>
        <button type="button" aria-label={`Hide ${name}`} onClick={() => onHidden(true)}>
          ›
        </button>
      </header>
      {children}
    </aside>
  );
}
