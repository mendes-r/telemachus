import type { StepStatus } from "../engine/run-state.js";

/** How each status of a Step is named and drawn, on the graph and in the Run panel. */
export const STEP_STATUS: Record<StepStatus, { label: string; icon: string }> = {
  "not-started": {
    label: "Not started",
    icon: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 2a6 6 0 1 1 0 12 6 6 0 0 1 0-12z",
  },
  running: { label: "Running", icon: "M12 2a10 10 0 1 0 10 10h-3a7 7 0 1 1-7-7V2z" },
  waiting: { label: "Waiting for approval", icon: "M6 4h4v16H6zm8 0h4v16h-4z" },
  succeeded: { label: "Succeeded", icon: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" },
  failed: {
    label: "Failed",
    icon: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  },
};
