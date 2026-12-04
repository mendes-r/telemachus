/** Tool names both the engine and the UI know. This module has no imports, so the browser bundle can use it. */
export const RUN_SCRIPT_TOOL = "run_script";

/** The name an MCP Tool is offered to the model under, which is what its calls are recorded with. */
export const offeredToolName = (server: string, tool: string) => `${server}__${tool}`;
