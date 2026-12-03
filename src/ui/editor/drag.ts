import type { DragEvent } from "react";
import type { Dropped } from "./form-state.js";

export const DRAG_TYPE = "application/x-telemachus-resource";

/** Props that let an element be dragged onto the canvas. */
export const draggableResource = (dropped: Dropped) => ({
  draggable: true,
  onDragStart: (e: DragEvent) => {
    // A tool row sits inside other elements: only the thing grabbed is dragged.
    e.stopPropagation();
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dropped));
    e.dataTransfer.effectAllowed = "copy";
  },
});

export const readDropped = (data: string): Dropped | null => (data ? (JSON.parse(data) as Dropped) : null);
