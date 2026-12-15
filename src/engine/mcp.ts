import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Confinement } from "./confinement.js";
import type { InventoryConflict, InventoryProblem } from "./resources.js";
import type { Env } from "./providers.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

export interface McpToolInfo {
  name: string;
  description: string;
}
export interface McpLocation {
  /** Config file path relative to the Workspace root, POSIX separators. */
  path: string;
}
/** available: started and listed tools. needs-setup: config can't be resolved, never started. conflict: same name defined differently, never started. failed: tried to start and could not. */
export type McpServerStatus = "available" | "needs-setup" | "conflict" | "failed";
export interface McpServerResource {
  name: string;
  status: McpServerStatus;
  locations: McpLocation[];
  tools: McpToolInfo[];
  /** Why the server is not available. */
  reason?: string;
}

/** Known config locations and the top-level key each uses for its server map. */
const CONFIG_FILES = [
  { path: ".mcp.json", key: "mcpServers" },
  { path: ".cursor/mcp.json", key: "mcpServers" },
  { path: ".vscode/mcp.json", key: "servers" },
] as const;

export const START_TIMEOUT_MS = 15_000;

export type Definition = Record<string, unknown>;
export interface Found {
  name: string;
  path: string;
  definition: Definition;
}

export const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );

export async function readConfigs(root: string): Promise<{ found: Found[]; problems: InventoryProblem[] }> {
  const found: Found[] = [];
  const problems: InventoryProblem[] = [];
  for (const { path, key } of CONFIG_FILES) {
    let text: string;
    try {
      text = await readFile(join(root, path), "utf8");
    } catch {
      continue;
    }
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const servers = parsed[key];
      if (servers === undefined) continue;
      if (!servers || typeof servers !== "object" || Array.isArray(servers))
        throw new Error(`"${key}" must be an object`);
      for (const [name, definition] of Object.entries(servers)) {
        if (!definition || typeof definition !== "object") throw new Error(`server "${name}" must be an object`);
        found.push({ name, path, definition: definition as Definition });
      }
    } catch (e) {
      problems.push({ path, message: `Could not read MCP config: ${(e as Error).message}` });
    }
  }
  return { found, problems };
}

/**
 * `${NAME}` and `${env:NAME}` are secrets read from the environment or `.env`; any other `${...}`
 * (`${input:id}`, `${workspaceFolder}`, ...) is host syntax Telemachus cannot resolve. Shared by the
 * Inventory and by Runs, so both agree on what a config means.
 */
export function resolveSecrets(
  definition: Definition,
  env: Env,
): { definition: Definition; missing: string[]; unsupported: string[] } {
  const missing = new Set<string>();
  const unsupported = new Set<string>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string")
      return v.replace(/\$\{([^}]*)\}/g, (whole, body: string) => {
        const name = body.startsWith("env:") ? body.slice(4) : body;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
          unsupported.add(whole);
          return whole;
        }
        const value = env[name];
        if (value === undefined || value === "") missing.add(name);
        return value ?? "";
      });
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { definition: walk(definition) as Definition, missing: [...missing], unsupported: [...unsupported] };
}

/** Tool listings of servers already started, so Inventory and validation do not respawn a server on every call. Per engine. */
export type ToolListCache = Map<string, { at: number; tools: Promise<McpToolInfo[]> }>;
const TOOL_CACHE_MS = 10_000;

/** What the MCP SDK passes on to a server of its own accord, which a confined one gets only if it is allowed. */
const WITHOUT_DEFAULTS = Object.fromEntries(Object.keys(getDefaultEnvironment()).map((name) => [name, undefined]));

/**
 * `cwd` is where a stdio server starts: Telemachus's own directory when not given. A confined Trial's server is launched
 * in its sandbox, and a remote one is asked only on a listed host.
 */
export function createTransport(definition: Definition, cwd?: string, confinement?: Confinement): Transport {
  const type = definition.type;
  if (
    (type === "http" || type === "sse" || (!definition.command && definition.url)) &&
    typeof definition.url === "string"
  ) {
    const options = {
      requestInit: { headers: (definition.headers ?? {}) as Record<string, string> },
      ...(confinement ? { fetch: confinement.fetch } : {}),
    };
    const url = new URL(definition.url);
    return type === "sse" ? new SSEClientTransport(url, options) : new StreamableHTTPClientTransport(url, options);
  }
  if (typeof definition.command !== "string") throw new Error("server needs a `command` or a `url`");
  const args = Array.isArray(definition.args) ? definition.args.map(String) : [];
  const env = (definition.env ?? {}) as Record<string, string>;
  const launch = confinement?.wrap(definition.command, args, { cwd: cwd ?? process.cwd(), env });
  return new StdioClientTransport({
    command: launch?.command ?? definition.command,
    args: launch?.args ?? args,
    // A variable that is `undefined` is left out of the process's environment.
    env: (launch ? { ...WITHOUT_DEFAULTS, ...launch.env } : { ...getDefaultEnvironment(), ...env }) as Record<
      string,
      string
    >,
    stderr: "pipe",
    ...(cwd ? { cwd } : {}),
  });
}

async function listTools(definition: Definition): Promise<McpToolInfo[]> {
  const client = new Client({ name: "telemachus", version: "0.0.0" });
  try {
    await client.connect(createTransport(definition), { timeout: START_TIMEOUT_MS });
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, { timeout: START_TIMEOUT_MS });
      tools.push(...page.tools.map((t) => ({ name: t.name, description: t.description ?? "" })));
      cursor = page.nextCursor;
    } while (cursor);
    return tools;
  } finally {
    await client.close().catch(() => {});
  }
}

/** Reads every known MCP config in place and starts each resolvable, unambiguous server to list its tools. */
export async function readMcpServers(
  root: string,
  env: Env,
  options: {
    only?: string[];
    cache?: ToolListCache;
    /** Check config only; leave `tools` undefined and start nothing. */ configOnly?: boolean;
  } = {},
): Promise<{ mcpServers: McpServerResource[]; conflicts: InventoryConflict[]; problems: InventoryProblem[] }> {
  const { found, problems } = await readConfigs(root);
  const byName = new Map<string, Found[]>();
  for (const f of found) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
  const list = (definition: Definition) => {
    const cache = options.cache;
    if (!cache) return listTools(definition);
    const key = canonical(definition);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TOOL_CACHE_MS) return hit.tools;
    const tools = listTools(definition);
    cache.set(key, { at: Date.now(), tools });
    tools.catch(() => cache.delete(key));
    return tools;
  };

  const mcpServers = await Promise.all(
    [...byName.entries()]
      .filter(([name]) => !options.only || options.only.includes(name))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(async ([name, defs]): Promise<McpServerResource> => {
        const locations = defs.map((d) => ({ path: d.path })).sort((a, b) => a.path.localeCompare(b.path));
        const base = { name, locations, tools: [] as McpToolInfo[] };
        if (new Set(defs.map((d) => canonical(d.definition))).size > 1) {
          return {
            ...base,
            status: "conflict",
            reason: `Defined differently in ${locations.map((l) => l.path).join(" and ")}`,
          };
        }
        const definition = defs[0]!.definition;
        const resolved = resolveSecrets(definition, env);
        if (resolved.unsupported.length > 0) {
          return {
            ...base,
            status: "needs-setup",
            reason: `Uses syntax Telemachus can't resolve: ${resolved.unsupported.join(", ")}`,
          };
        }
        if (resolved.missing.length > 0) {
          return {
            ...base,
            status: "needs-setup",
            reason: `Missing secret ${resolved.missing.join(", ")}. Add it to your environment or the Workspace .env file.`,
          };
        }
        if (options.configOnly) return { ...base, status: "available", tools: undefined as never };
        try {
          return { ...base, status: "available", tools: await list(resolved.definition) };
        } catch (e) {
          const message = (e as Error).message;
          problems.push({ path: locations[0]!.path, message: `MCP server "${name}" failed to start: ${message}` });
          return { ...base, status: "failed", reason: message };
        }
      }),
  );
  const conflicts = mcpServers
    .filter((s) => s.status === "conflict")
    .map((s): InventoryConflict => ({ kind: "mcp-server", name: s.name, paths: s.locations.map((l) => l.path) }));
  return { mcpServers, conflicts, problems };
}
