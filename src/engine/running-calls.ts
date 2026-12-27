import type { RunEvent } from "./runs.js";

/** The `result` of a call the Run was cancelled under. */
export const CANCELLED_CALL_TEXT = "The Run was cancelled before this call ended.";

/** The `result` of a call that was under way in a Parallel Path when another one failed the Run. */
export const STOPPED_CALL_TEXT = "The Run failed in another Parallel Path before this call ended.";

/** Keeps the end of a call: what it gave back, and whether it failed. */
export type EndCall = (result: string, failed: boolean) => void;

/**
 * The MCP, file and shell tool calls of a Run that are under way. Each is recorded once, when it ends or when the Run
 * is cancelled, or fails in another Parallel Path, under it. An `ask_operator` call is not among them: its question says how long it waited.
 */
export class RunningCalls {
  private readonly running = new Set<EndCall>();

  constructor(private readonly emit: (event: RunEvent) => void) {}

  /** Notes that a call has started. The caller says when it ends. */
  start(call: { step: string; tool: string; args: unknown }): EndCall {
    const startedAt = new Date().toISOString();
    const end: EndCall = (result, failed) => {
      if (!this.running.delete(end)) return; // already recorded as cancelled
      this.emit({ type: "tool-call", ...call, result, ...(failed ? { failed } : {}), startedAt });
    };
    this.running.add(end);
    return end;
  }

  /** Records every call under way as cut short. Called before it is aborted, while the Run's events are still kept. */
  cancel(result = CANCELLED_CALL_TEXT): void {
    for (const end of [...this.running]) end(result, true);
  }
}
