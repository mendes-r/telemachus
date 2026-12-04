/** Tool names both the engine and the UI know. This module has no imports, so the browser bundle can use it. */
export const RUN_SCRIPT_TOOL = "run_script";
export const READ_FILE_TOOL = "read_file";
export const SEARCH_TOOL = "search";
export const WRITE_FILE_TOOL = "write_file";
export const EDIT_FILE_TOOL = "edit_file";
export const SHELL_TOOL = "run_command";

/** The name an MCP Tool is offered to the model under, which is what its calls are recorded with. */
export const offeredToolName = (server: string, tool: string) => `${server}__${tool}`;
