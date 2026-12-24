// Stands in for the demo's two MCP servers, which npx would fetch from the network: the tools its Workflow calls.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { z } from "zod";

const answer = (text) => ({ content: [{ type: "text", text }] });
const server = new McpServer({ name: "demo", version: "1.0.0" });
server.registerTool(
  "read_text_file",
  { description: "Reads a file", inputSchema: { path: z.string() } },
  async ({ path }) => answer(readFileSync(path, "utf8")),
);
server.registerTool(
  "create_entities",
  {
    description: "Creates entities",
    inputSchema: {
      entities: z.array(z.object({ name: z.string(), entityType: z.string(), observations: z.array(z.string()) })),
    },
  },
  async ({ entities }) => answer(JSON.stringify(entities)),
);
await server.connect(new StdioServerTransport());
