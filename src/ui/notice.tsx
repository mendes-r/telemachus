/**
 * A message to the Designer or Operator about an error, a warning or something worth knowing. Every mode shows its
 * messages this way. It takes part in the page's layout, so it never covers a control, and it is scrolled into view
 * when it appears. An error or a warning is announced at once; an info politely.
 */
import { useEffect, useRef, type ReactNode } from "react";

export type NoticeLevel = "info" | "warning" | "error";

export interface NoticeProps {
  level: NoticeLevel;
  children: ReactNode;
  /** A control that deals with the cause, such as a button that opens Settings. */
  action?: ReactNode;
  /** Given, the Notice has a dismiss button. Without it the Notice stays until its owner stops rendering it. */
  onDismiss?: () => void;
  id?: string;
  className?: string;
}

export function Notice({ level, children, action, onDismiss, id, className }: NoticeProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Nearest, so that a Notice already on screen does not move the page.
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div
      ref={ref}
      id={id}
      className={["notice", `notice-${level}`, className].filter(Boolean).join(" ")}
      data-level={level}
      role={level === "info" ? "status" : "alert"}
    >
      <div className="notice-body">{children}</div>
      {action}
      {onDismiss && (
        <button type="button" className="notice-dismiss" aria-label="Dismiss" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}
