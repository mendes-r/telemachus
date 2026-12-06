import { Badge } from "./badge.js";

export type Mode = "builder" | "run";

export const approvalsLabel = (n: number) => `${n} pending approval${n === 1 ? "" : "s"}`;

/**
 * The Builder/Run switch: it changes only the view, never permissions. The app renders it once, outside both modes, so
 * it stays put and its thumb can slide across.
 */
export function ModeToggle({
  mode,
  onChange,
  pendingApprovals = 0,
  runDisabled = false,
}: {
  mode: Mode;
  onChange(mode: Mode): void;
  pendingApprovals?: number;
  /** Run mode needs an open Workflow: until there is one, the Run button can't be pressed. Its badge still shows. */
  runDisabled?: boolean;
}) {
  return (
    <div role="group" aria-label="Mode" className="mode-toggle" data-mode={mode}>
      <button aria-pressed={mode === "builder"} onClick={() => onChange("builder")}>
        Builder
      </button>
      <button
        aria-pressed={mode === "run"}
        disabled={runDisabled && mode !== "run"}
        title={runDisabled && mode !== "run" ? "Open a Workflow first" : undefined}
        onClick={() => onChange("run")}
      >
        Run
        <Badge count={pendingApprovals} label={approvalsLabel(pendingApprovals)} />
      </button>
    </div>
  );
}
