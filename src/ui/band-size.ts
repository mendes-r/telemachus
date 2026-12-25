import { useState } from "react";

/** Remembers in the browser how wide each band was dragged. */
const WIDTHS = "telemachus.bandWidths";

/** From this width a band has room for tables and columns. */
const ROOMY = 640;

export interface BandSize {
  /** The open band takes the whole window. */
  full: boolean;
  setFull: (full: boolean) => void;
  /** How wide a band was dragged, in pixels. Absent, it keeps the width it is designed for. */
  widthOf: (band: string) => number | undefined;
  /** Undefined puts back the width the band is designed for. */
  setWidth: (band: string, width: number | undefined) => void;
  /** The open band has room for tables and columns. */
  roomy: boolean;
}

function storedWidths(): Record<string, number> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(WIDTHS) ?? "{}");
    if (!stored || typeof stored !== "object") return {};
    return Object.fromEntries(Object.entries(stored).filter(([, width]) => Number.isFinite(width)));
  } catch {
    return {};
  }
}

/**
 * How much room the bands of a Dock take. `view` is what the open band shows, when that is remembered apart from the
 * band itself, and `startsFull` whether it opens at the full width.
 */
export function useBandSize(
  mode: "builder" | "benchmark" | "run",
  openId: string | null,
  { view = openId, startsFull = false }: { view?: string | null; startsFull?: boolean } = {},
): BandSize {
  const [widths, setWidths] = useState(storedWidths);
  const [fulls, setFulls] = useState<Record<string, boolean>>({});
  const widthOf = (band: string) => widths[`${mode}.${band}`];
  const full = openId !== null && view !== null && (fulls[view] ?? startsFull);
  return {
    full,
    setFull: (next) => view !== null && setFulls((was) => ({ ...was, [view]: next })),
    widthOf,
    setWidth: (band, width) => {
      const { [`${mode}.${band}`]: _, ...next } = widths;
      if (width !== undefined) next[`${mode}.${band}`] = Math.round(width);
      setWidths(next);
      localStorage.setItem(WIDTHS, JSON.stringify(next));
    },
    roomy: full || (openId !== null && (widthOf(openId) ?? 0) >= ROOMY),
  };
}
