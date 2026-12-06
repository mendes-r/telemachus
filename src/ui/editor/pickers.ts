import type { Inventory, ProviderInfo } from "../../engine/index.js";

export interface SkillOption {
  name: string;
  description: string;
  conflict: boolean;
}

/** Skills a Step may name: exactly those in the Inventory, conflicts flagged. */
export function skillOptions(inv: Inventory): SkillOption[] {
  const conflicted = new Set(inv.conflicts.filter((c) => c.kind === "skill").map((c) => c.name));
  const seen = new Map<string, SkillOption>();
  for (const s of inv.skills)
    if (!seen.has(s.name))
      seen.set(s.name, { name: s.name, description: s.description, conflict: conflicted.has(s.name) });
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

/**
 * The model name after switching to `provider`: the current name if that Provider's list has it, else the list's first
 * model, so a name that belongs to another Provider is never left behind. A Provider with no list (Azure, or a failed
 * call) clears the name, which validation flags until one is typed. Before any list has loaded the name is kept.
 */
export function modelOnProviderSwitch(list: ProviderInfo[] | undefined, provider: string, name: string): string {
  if (!list) return name;
  const models = list.find((p) => p.id === provider)?.models ?? [];
  if (models.length === 0) return "";
  return models.some((m) => m.id === name) ? name : models[0].id;
}

/**
 * A non-blocking warning for a saved model name, or undefined. A Provider that can't be used gives its own problem
 * instead of a model warning. A name its live list lacks is "not offered"; a Provider with no list, a list not loaded
 * yet, or an empty name never warns.
 */
export function modelWarning(list: ProviderInfo[] | undefined, provider: string, name: string): string | undefined {
  const info = list?.find((p) => p.id === provider);
  if (!info) return undefined;
  if (!info.usable) return info.problem;
  if (name === "" || info.models.length === 0 || info.models.some((m) => m.id === name)) return undefined;
  return `${name} is not offered by ${provider}.`;
}

export interface ProviderOption {
  value: string;
  label: string;
  disabled: boolean;
}

/**
 * The Provider picker's options, as the server labels them. A Provider that can't be used yet is greyed out with its
 * reason, unless it is the one already chosen: that stays selectable, flagged "current". Before the list has loaded
 * only the current Provider is shown, as loading, not as a bare id.
 */
export function providerOptions(list: ProviderInfo[] | undefined, current: string): ProviderOption[] {
  if (!list) return [{ value: current, label: "Loading Providers…", disabled: false }];
  return list.map((p) => ({
    value: p.id,
    label: p.usable ? p.label : `${p.label} (${p.id === current ? "current, " : ""}unavailable: ${p.problem})`,
    disabled: !p.usable && p.id !== current,
  }));
}
