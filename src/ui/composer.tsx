import type { ReactNode } from "react";

/**
 * The box a person writes in at the foot of a side panel, with its buttons inside it. It grows with its text. Enter
 * sends when `onSend` is given, and Shift+Enter makes a new line.
 */
export function Composer({
  label,
  placeholder = label,
  value,
  onChange,
  onSend,
  children,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  onSend?: () => void;
  /** Its buttons. */
  children: ReactNode;
}) {
  return (
    <div className="composer">
      <textarea
        aria-label={label}
        placeholder={placeholder}
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Not while an input method is composing.
          if (!onSend || e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onSend();
        }}
      />
      <div className="side-panel-actions">{children}</div>
    </div>
  );
}
