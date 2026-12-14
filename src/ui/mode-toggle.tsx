import { Badge } from "./badge.js";

export type Mode = "builder" | "run" | "benchmark";

export const approvalsLabel = (n: number) => `${n} pending approval${n === 1 ? "" : "s"}`;

/**
 * The mode switch: it changes only the view, never permissions. The app renders it once, outside both modes, so
 * it stays put and its thumb can slide across.
 */
export function ModeToggle({
  mode,
  onChange,
  pendingApprovals = 0,
  runDisabled = null,
}: {
  mode: Mode;
  onChange(mode: Mode): void;
  pendingApprovals?: number;
  /**
   * Why Run mode can't be opened yet (no Workflow open, or it has problems), shown as the Run button's tooltip. While
   * set, the button can't be pressed; its badge still shows.
   */
  runDisabled?: string | null;
}) {
  const blocked = runDisabled !== null && mode !== "run";
  return (
    <div role="group" aria-label="Mode" className="mode-toggle" data-mode={mode}>
      <button aria-pressed={mode === "builder"} onClick={() => onChange("builder")}>
        Builder
      </button>
      <button
        aria-pressed={mode === "run"}
        disabled={blocked}
        title={blocked ? runDisabled : undefined}
        onClick={() => onChange("run")}
      >
        Run
        <Badge count={pendingApprovals} label={approvalsLabel(pendingApprovals)} />
      </button>
      <button aria-pressed={mode === "benchmark"} onClick={() => onChange("benchmark")}>
        Benchmark
      </button>
    </div>
  );
}
