import { createContext, useContext } from "react";
import { Badge } from "./badge.js";

export type Mode = "builder" | "run";

export const approvalsLabel = (n: number) => `${n} pending approval${n === 1 ? "" : "s"}`;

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

export interface ModeControl {
  mode: Mode;
  onChange(mode: Mode): void;
  pendingApprovals: number;
}

/** Lets the Dock show the mode toggle without each mode passing it down. */
export const ModeContext = createContext<ModeControl | null>(null);

/** The mode toggle for the action bar, or nothing outside an app. */
export function BarModeToggle() {
  const ctx = useContext(ModeContext);
  if (!ctx) return null;
  return <ModeToggle mode={ctx.mode} onChange={ctx.onChange} pendingApprovals={ctx.pendingApprovals} />;
}
