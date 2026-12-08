import { useState, type CSSProperties, type ReactNode } from "react";

/**
 * A warning sign that opens what it warns about, and takes no room until asked to. It shows a count when there is more
 * than one thing.
 */
export function WarningSign({
  label,
  count,
  defaultOpen = false,
  className,
  style,
  testId,
  name,
  children,
}: {
  /** The sign's accessible name and tooltip. */
  label: string;
  count: number;
  defaultOpen?: boolean;
  /** Places and colours the sign. */
  className: string;
  style?: CSSProperties;
  testId?: string;
  /** Names the whole as a landmark. */
  name?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <aside
      className={`warning-sign ${className}`}
      style={style}
      data-testid={testId}
      aria-label={name}
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
    >
      <button
        type="button"
        className="warning-sign-toggle"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M12 4l9 16H3zM12 10v4M12 17v.5" />
        </svg>
        {count > 1 && <span aria-hidden="true">{count}</span>}
      </button>
      {open && <div className="warning-sign-body">{children}</div>}
    </aside>
  );
}
