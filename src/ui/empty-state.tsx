import type { ReactNode } from "react";

/** Builder mode, no Workflow open: three Steps joined by Transitions, flat, in the mode's palette. */
export function BuilderIllustration() {
  return (
    <svg className="illustration" viewBox="0 0 320 200" aria-hidden="true" focusable="false">
      <path className="ill-line" d="M96 100h44M220 100h-44" />
      <rect className="ill-frame" x="24" y="68" width="80" height="64" rx="16" />
      <rect className="ill-primary" x="120" y="52" width="80" height="96" rx="20" />
      <rect className="ill-accent" x="216" y="68" width="80" height="64" rx="16" />
      <circle className="ill-frame" cx="160" cy="100" r="12" />
      <rect className="ill-surface" x="40" y="88" width="48" height="8" rx="4" />
      <rect className="ill-surface" x="40" y="104" width="32" height="8" rx="4" />
      <rect className="ill-surface" x="232" y="88" width="48" height="8" rx="4" />
      <rect className="ill-surface" x="232" y="104" width="32" height="8" rx="4" />
    </svg>
  );
}

/** Run mode, no Run selected: a path of stops with a play marker, flat, in the mode's palette. */
export function RunIllustration() {
  return (
    <svg className="illustration" viewBox="0 0 320 200" aria-hidden="true" focusable="false">
      <path className="ill-line" d="M40 150h80M200 150h80M120 150l40-70M160 80l40 70" />
      <circle className="ill-accent" cx="40" cy="150" r="16" />
      <circle className="ill-accent" cx="280" cy="150" r="16" />
      <circle className="ill-frame" cx="160" cy="80" r="44" />
      <path className="ill-primary" d="M148 62l32 18-32 18z" />
      <circle className="ill-surface" cx="120" cy="150" r="10" />
      <circle className="ill-surface" cx="200" cy="150" r="10" />
    </svg>
  );
}

/** An illustration, a heading and one primary pill, centred in the content area. */
export function EmptyState({
  illustration,
  title,
  action,
  onAction,
}: {
  illustration: ReactNode;
  title: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="empty-state">
      {illustration}
      <p className="empty-title">{title}</p>
      <button type="button" className="primary" onClick={onAction}>
        {action}
      </button>
    </div>
  );
}
