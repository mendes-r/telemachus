// Tiny real stdio MCP server. Usage: node fixture-mcp-server.mjs <toolName>... ; each tool is described as "Tool <name>".
// A tool named "hang" never answers.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { appendFileSync } from "node:fs";
import { z } from "zod";

const server = new McpServer({ name: "fixture", version: "1.0.0" });
for (const name of process.argv.slice(2)) {
  server.registerTool(name, { description: `Tool ${name}`, inputSchema: { text: z.string() } }, async ({ text }) =>
    name === "hang" ? new Promise(() => {}) : { content: [{ type: "text", text }] },
  );
}
await server.connect(new StdioServerTransport());

// Optional start log for tests: "<label> <pid>" per process start.
if (process.env.FIXTURE_LOG)
  appendFileSync(
    process.env.FIXTURE_LOG,
    `${process.env.FIXTURE_LABEL ?? "?"} ${process.pid}
`,
  );
