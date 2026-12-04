import { useRef, type KeyboardEvent } from "react";

/** What a button that drops something down shares: closing it, by Escape too, puts focus back on the button. */
export function usePopover(open: boolean, onClose: () => void) {
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    onClose();
    button.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open || e.key !== "Escape") return;
    // Handled here, so the panel stays open.
    e.preventDefault();
    close();
  };
  return { button, close, onKeyDown };
}
