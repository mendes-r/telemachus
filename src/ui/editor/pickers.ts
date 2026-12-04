import type { Inventory } from "../../engine/index.js";

export interface SkillOption {
  name: string;
  description: string;
  /** The skill file's text and path. */
  content: string;
  path: string;
  /** Where the skill is defined differently, when it is in conflict; otherwise empty. */
  conflictPaths: string[];
  /** Names of the Skill Scripts that declaring the skill grants. */
  scripts: string[];
}

/** Skills a Step may name: exactly those in the Inventory, conflicts flagged. */
export function skillOptions(inv: Inventory): SkillOption[] {
  const conflicted = new Map(inv.conflicts.filter((c) => c.kind === "skill").map((c) => [c.name, c.paths]));
  const seen = new Map<string, SkillOption>();
  for (const s of inv.skills)
    if (!seen.has(s.name))
      seen.set(s.name, {
        name: s.name,
        description: s.description,
        content: s.content,
        path: s.path,
        conflictPaths: conflicted.get(s.name) ?? [],
        scripts: s.scripts.map((script) => script.name),
      });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface McpToolOption {
  server: string;
  /** Null for a server that lists no tools (needs setup, conflict, failed). */
  tool: string | null;
  description: string;
  /** The config files that define the server. */
  paths: string[];
  status: Inventory["mcpServers"][number]["status"];
  selectable: boolean;
  note?: string;
}

/** MCP tools a Step may name. Servers that are not available are shown, not selectable. */
export function mcpToolOptions(inv: Inventory): McpToolOption[] {
  const out: McpToolOption[] = [];
  for (const s of inv.mcpServers) {
    const server = { server: s.name, paths: s.locations.map((l) => l.path), status: s.status };
    if (s.status !== "available") {
      out.push({ ...server, tool: null, description: "", selectable: false, note: s.reason });
      continue;
    }
    for (const t of [...s.tools].sort((a, b) => a.name.localeCompare(b.name)))
      out.push({ ...server, tool: t.name, description: t.description, selectable: true });
  }
  return out;
}

/** The one line a row shows of a description. */
export const firstLine = (text: string) => text.split("\n")[0]!;

/** Why a server that isn't available isn't, as a row shows it. */
export function serverProblem(option: McpToolOption): string | null {
  if (option.status === "available") return null;
  const status = option.status === "needs-setup" ? "needs setup" : option.status;
  return option.note ? `${status}: ${option.note}` : status;
}
