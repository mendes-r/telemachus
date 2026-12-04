import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readSkillScripts, type SkillScript } from "./skill-scripts.js";

/** A skill found in the Workspace, in the shared Resource shape. */
export interface SkillResource {
  kind: "skill";
  name: string;
  description: string;
  /** Skills directory it was found in, relative to the Workspace root. */
  location: string;
  /** Path of the skill file relative to the Workspace root, POSIX separators. */
  path: string;
  content: string;
  /** Executable files directly in the skill's `scripts` folder. */
  scripts: SkillScript[];
}

export type Resource = SkillResource;

/** A Resource file that could not be read or understood. */
export interface InventoryProblem {
  path: string;
  message: string;
}

/** The same Resource name defined differently in more than one place. */
export interface InventoryConflict {
  kind: Resource["kind"] | "mcp-server";
  name: string;
  paths: string[];
}

export interface ReaderResult {
  resources: Resource[];
  problems: InventoryProblem[];
}

/** A small, read-only reader for one place Resources live. Adding a location means adding a reader. */
export interface ResourceReader {
  read(workspaceDir: string): Promise<ReaderResult>;
}

/** Parses `---` delimited frontmatter of simple `key: value` lines. */
function parseFrontmatter(text: string): { data: Record<string, string>; error?: string } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { data: {}, error: "missing frontmatter" };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) return { data: {}, error: "frontmatter is not closed" };
  const data: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (m) data[m[1]!] = m[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { data };
}

/** Reads `<location>/<skill>/SKILL.md` for each skill directory in a skills location. */
export function skillsReader(location: string): ResourceReader {
  return {
    async read(workspaceDir) {
      const resources: Resource[] = [];
      const problems: InventoryProblem[] = [];
      let dirs: string[];
      try {
        dirs = (await readdir(join(workspaceDir, location), { withFileTypes: true }))
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
          .sort();
      } catch {
        return { resources, problems };
      }
      for (const dir of dirs) {
        const path = `${location}/${dir}/SKILL.md`;
        let content: string;
        try {
          content = await readFile(join(workspaceDir, path), "utf8");
        } catch {
          continue; // not a skill directory
        }
        const { data, error } = parseFrontmatter(content);
        if (error) problems.push({ path, message: error });
        else if (!data.name) problems.push({ path, message: "frontmatter has no name" });
        else {
          const skillScripts = await readSkillScripts(workspaceDir, `${location}/${dir}`);
          problems.push(...skillScripts.problems);
          resources.push({
            kind: "skill",
            name: data.name,
            description: data.description ?? "",
            location,
            path,
            content,
            scripts: skillScripts.scripts,
          });
        }
      }
      return { resources, problems };
    },
  };
}

export const KNOWN_SKILL_LOCATIONS = [".github/skills", ".claude/skills", ".agents/skills"];

export const defaultReaders: ResourceReader[] = KNOWN_SKILL_LOCATIONS.map(skillsReader);

/** What copies of a Resource must share: its definition and, for a skill, its scripts' names and contents. */
async function definition(workspaceDir: string, r: Resource): Promise<string> {
  const scripts = await Promise.all(
    r.scripts.map(async (s) => [s.name, await readFile(join(workspaceDir, s.path), "base64")]),
  );
  return JSON.stringify([r.description, r.content, scripts]);
}

/** Flags names defined differently in more than one place; identical copies are not conflicts. */
export async function findConflicts(workspaceDir: string, resources: Resource[]): Promise<InventoryConflict[]> {
  const byKey = new Map<string, Resource[]>();
  for (const r of resources) {
    const key = `${r.kind}:${r.name}`;
    byKey.set(key, [...(byKey.get(key) ?? []), r]);
  }
  const conflicts: InventoryConflict[] = [];
  for (const group of byKey.values()) {
    if (group.length === 1) continue;
    const definitions = await Promise.all(group.map((r) => definition(workspaceDir, r)));
    if (new Set(definitions).size === 1) continue;
    conflicts.push({ kind: group[0]!.kind, name: group[0]!.name, paths: group.map((r) => r.path).sort() });
  }
  return conflicts.sort((a, b) => a.name.localeCompare(b.name));
}
