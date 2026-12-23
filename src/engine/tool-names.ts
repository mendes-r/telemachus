/** How the tools offered to a Step are named. The page reads these names too, so nothing here may need Node. */

/** The tool a Step asks an Operator Question with. */
export const ASK_OPERATOR_TOOL = "ask_operator";

/** An MCP tool as offered to a Step's model: namespaced by server so names never collide. */
export const offeredToolName = (server: string, tool: string) => `${server}__${tool}`;

/** Whether an offered tool is an MCP server's, rather than one of Telemachus's own. */
export const isMcpTool = (name: string) => name.includes("__");
