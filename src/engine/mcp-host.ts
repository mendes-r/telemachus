import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DynamicStructuredTool } from "@langchain/core/tools";
import type { Confinement } from "./confinement.js";
import {
  canonical,
  createTransport,
  resolveSecrets,
  START_TIMEOUT_MS,
  type Definition,
  type readConfigs,
} from "./mcp.js";
import type { Env } from "./providers.js";
import { offeredToolName } from "./tool-names.js";
import type { Step } from "./workflow-schema.js";

export type McpUsageErrorCode =
  | "unknown-mcp-server"
  | "mcp-server-conflict"
  | "mcp-needs-setup"
  | "missing-secret"
  | "unknown-mcp-tool"
  | "mcp-start-failed";

/** A problem the Operator can fix, found before any Run work starts. */
export class McpUsageError extends Error {
  constructor(
    readonly code: McpUsageErrorCode,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

export interface McpHost {
  /** Exactly the tools the Step declared, as LangChain tools. */
  toolsFor(step: Step): DynamicStructuredTool[];
  /** Stops every server this host started. Safe to call more than once. */
  stop(): Promise<void>;
}

const NO_HOST: McpHost = { toolsFor: () => [], stop: async () => {} };

const resultText = (result: unknown): string => {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return JSON.stringify(result);
  return content.map((c) => (c?.type === "text" ? String(c.text) : JSON.stringify(c))).join("\n");
};

/**
 * Starts only the servers the given Steps reference. Everything fixable (unknown or conflicting servers,
 * missing secrets, undeclared tools) is checked first, so a bad Run starts no processes at all where possible.
 */
export async function startMcpHost(
  /** Reads the MCP configuration. Asked only when a Step uses a server. */
  configs: () => Promise<Pick<Awaited<ReturnType<typeof readConfigs>>, "found">>,
  env: Env,
  steps: Step[],
  /** Where stdio servers start. Asked for only once the configuration is found good, just before the first starts. */
  cwd: () => Promise<string>,
  /** A confined Trial's: its servers run in its sandbox, and get no secret it doesn't allow. */
  confinement?: Confinement,
): Promise<McpHost> {
  const refs = steps.flatMap((s) => s.mcpTools);
  if (refs.length === 0) return NO_HOST;
  const wanted = [...new Set(refs.map((r) => r.server))];

  const { found } = await configs();
  const resolved = new Map<string, Definition>();
  const problems: string[] = [];
  let firstCode: McpUsageErrorCode | undefined;
  const secrets = confinement ? confinement.allowed(env) : env;
  const unset = confinement
    ? "which is not set, or not in the Benchmark's allowedEnv."
    : "which is not set. Add it to your environment or the Workspace .env file.";
  const fail = (code: McpUsageErrorCode, message: string) => {
    firstCode ??= code;
    problems.push(message);
  };
  for (const name of wanted) {
    const defs = found.filter((f) => f.name === name);
    if (defs.length === 0) {
      fail("unknown-mcp-server", `MCP server "${name}" is not defined in this Workspace`);
    } else if (new Set(defs.map((d) => canonical(d.definition))).size > 1) {
      fail(
        "mcp-server-conflict",
        `MCP server "${name}" is defined differently in ${defs.map((d) => d.path).join(" and ")}`,
      );
    } else {
      const r = resolveSecrets(defs[0]!.definition, secrets);
      if (r.unsupported.length > 0)
        fail(
          "mcp-needs-setup",
          `MCP server "${name}" uses syntax Telemachus can't resolve: ${r.unsupported.join(", ")}`,
        );
      else if (r.missing.length > 0)
        fail("missing-secret", `MCP server "${name}" needs ${r.missing.join(", ")}, ${unset}`);
      else resolved.set(name, r.definition);
    }
  }
  if (firstCode) throw new McpUsageError(firstCode, problems.join("; "), problems);

  const startIn = await cwd();
  const clients = new Map<string, Client>();
  const stop = async () => {
    const all = [...clients.values()];
    clients.clear();
    await Promise.all(all.map((c) => c.close().catch(() => {})));
  };
  try {
    const listed = new Map<string, Set<string>>();
    const descriptions = new Map<string, { description: string; schema: Record<string, unknown> }>();
    for (const [name, definition] of resolved) {
      const client = new Client({ name: "telemachus", version: "0.0.0" });
      clients.set(name, client);
      try {
        await client.connect(createTransport(definition, startIn, confinement), { timeout: START_TIMEOUT_MS });
        const names = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await client.listTools({ cursor }, { timeout: START_TIMEOUT_MS });
          for (const t of page.tools) {
            names.add(t.name);
            descriptions.set(offeredToolName(name, t.name), {
              description: t.description ?? "",
              schema: t.inputSchema as Record<string, unknown>,
            });
          }
          cursor = page.nextCursor;
        } while (cursor);
        listed.set(name, names);
      } catch (e) {
        throw new McpUsageError("mcp-start-failed", `MCP server "${name}" failed to start: ${(e as Error).message}`);
      }
    }
    for (const r of refs) {
      if (!listed.get(r.server)?.has(r.tool))
        fail("unknown-mcp-tool", `MCP server "${r.server}" has no tool "${r.tool}"`);
    }
    if (firstCode) throw new McpUsageError(firstCode, problems.join("; "), problems);

    return {
      toolsFor: (step) =>
        step.mcpTools.map(({ server, tool }) => {
          const name = offeredToolName(server, tool);
          const info = descriptions.get(name)!;
          return new DynamicStructuredTool({
            name,
            description: info.description,
            schema: info.schema as never,
            func: async (args: unknown) => {
              const result = await clients
                .get(server)!
                .callTool({ name: tool, arguments: args as Record<string, unknown> });
              const text = resultText(result);
              if ((result as { isError?: boolean }).isError) throw new Error(text);
              return text;
            },
          });
        }),
      stop,
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
