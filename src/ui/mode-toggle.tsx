import { Badge } from "./badge.js";
import { approvalsLabel } from "./run-mode.js";

export type Mode = "builder" | "run";

/** The Builder/Run toggle: it changes only the view, never permissions. */
export function ModeToggle({
  mode,
  onChange,
  pendingApprovals = 0,
}: {
  mode: Mode;
  onChange(mode: Mode): void;
  pendingApprovals?: number;
}) {
  return (
    <div role="group" aria-label="Mode" className="mode-toggle">
      <button aria-pressed={mode === "builder"} onClick={() => onChange("builder")}>
        Builder
      </button>
      <button aria-pressed={mode === "run"} onClick={() => onChange("run")}>
        Run
        <Badge count={pendingApprovals} label={approvalsLabel(pendingApprovals)} />
      </button>
    </div>
  );
}
