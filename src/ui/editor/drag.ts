import type { DragEvent } from "react";
import type { Dropped } from "./form-state.js";

export const DRAG_TYPE = "application/x-telemachus-resource";

/**
 * What is being dragged, on the root element while a drag lasts (`data-dragging="skill"`), so a Step can show where a
 * skill may be dropped. The drag's own data can't be read until the drop.
 */
const setDragging = (kind: Dropped["kind"] | null) => {
  if (kind) document.documentElement.dataset.dragging = kind;
  else delete document.documentElement.dataset.dragging;
};

/** Props that let an element be dragged onto the canvas. */
export const draggableResource = (dropped: Dropped) => ({
  draggable: true,
  onDragStart: (e: DragEvent) => {
    // A block sits inside other elements: only the thing grabbed is dragged.
    e.stopPropagation();
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dropped));
    e.dataTransfer.effectAllowed = "copy";
    setDragging(dropped.kind);
  },
  onDragEnd: () => setDragging(null),
});

export const endDrag = () => setDragging(null);

export const readDropped = (data: string): Dropped | null => (data ? (JSON.parse(data) as Dropped) : null);
