export type Mode = "builder" | "run";

/** The Builder/Run toggle: it changes only the view, never permissions. */
export function ModeToggle({ mode, onChange }: { mode: Mode; onChange(mode: Mode): void }) {
  return (
    <div role="group" aria-label="Mode">
      <button aria-pressed={mode === "builder"} onClick={() => onChange("builder")}>
        Builder
      </button>
      <button aria-pressed={mode === "run"} onClick={() => onChange("run")}>
        Run
      </button>
    </div>
  );
}
