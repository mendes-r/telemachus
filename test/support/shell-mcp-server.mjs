// A stdio MCP server with one tool, `sh`, which runs a shell command as the server's own child and returns what it said.
// It has no dependencies, so that it can be committed into a fixture Workspace and started inside a Trial repository.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

const results = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: "shell", version: "1.0.0" },
  }),
  "tools/list": () => ({
    tools: [{ name: "sh", inputSchema: { type: "object", properties: { command: { type: "string" } } } }],
  }),
  "tools/call": ({ arguments: { command } }) => {
    // Not spawnSync's default, which would leave the server's own environment out of what is checked.
    const { stdout, stderr, status } = spawnSync("/bin/sh", ["-c", command], { encoding: "utf8", env: process.env });
    return { content: [{ type: "text", text: `${stdout}${stderr}Exit code: ${status}` }] };
  },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id !== undefined) send({ id, result: results[method]?.(params) ?? {} });
});
