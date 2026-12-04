/** What a Tool call came to: what the model receives, and what the Run records about it besides. */
export interface ToolOutcome {
  result: string;
  /** Set when Telemachus would not do what was asked. */
  refused?: boolean;
  /** How a process ended: its exit code, or what stopped it. It is also the last line of `result`. */
  exit?: string;
}

/** Built-in Tools and Skill Scripts return a ToolOutcome; any other Tool returns only its result. */
export const toolOutcome = (returned: unknown): ToolOutcome =>
  typeof returned === "object" && returned !== null && "result" in returned
    ? (returned as ToolOutcome)
    : { result: String(returned) };
