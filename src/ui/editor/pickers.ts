import type { Inventory } from "../../engine/index.js";

export interface SkillOption {
  name: string;
  description: string;
  conflict: boolean;
  /** Names of the Skill Scripts that declaring the skill grants. */
  scripts: string[];
}

/** Skills a Step may name: exactly those in the Inventory, conflicts flagged. */
export function skillOptions(inv: Inventory): SkillOption[] {
  const conflicted = new Set(inv.conflicts.filter((c) => c.kind === "skill").map((c) => c.name));
  const seen = new Map<string, SkillOption>();
  for (const s of inv.skills)
    if (!seen.has(s.name))
      seen.set(s.name, {
        name: s.name,
        description: s.description,
        conflict: conflicted.has(s.name),
        scripts: s.scripts.map((script) => script.name),
      });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface McpToolOption {
  server: string;
  /** Null for a server that lists no tools (needs setup, conflict, failed). */
  tool: string | null;
  status: Inventory["mcpServers"][number]["status"];
  selectable: boolean;
  note?: string;
}

/** MCP tools a Step may name. Servers that are not available are shown, not selectable. */
export function mcpToolOptions(inv: Inventory): McpToolOption[] {
  const out: McpToolOption[] = [];
  for (const s of inv.mcpServers) {
    if (s.status !== "available") {
      out.push({ server: s.name, tool: null, status: s.status, selectable: false, note: s.reason });
      continue;
    }
    for (const t of [...s.tools].sort((a, b) => a.name.localeCompare(b.name)))
      out.push({ server: s.name, tool: t.name, status: s.status, selectable: true });
  }
  return out;
}
