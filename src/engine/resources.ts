import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { KNOWN_SKILL_LOCATIONS } from "./skill-editing.js";

export { KNOWN_SKILL_LOCATIONS };

/** Folders whose files are no Resources of the Workspace: git's, installed packages, and what Telemachus keeps. */
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([".git", "node_modules", ".telemachus"]);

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
  /** `readText` reads a file of the Workspace by its path in it; it throws when there is none to read. */
  read(workspaceDir: string, readText?: ReadText): Promise<ReaderResult>;
}

type ReadText = (workspaceDir: string, path: string) => Promise<string>;

const readAnywhere: ReadText = (workspaceDir, path) => readFile(join(workspaceDir, path), "utf8");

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

/** A skill file's frontmatter, or why it isn't a skill. */
export function parseSkill(content: string): { name: string; description: string } | { problem: string } {
  const { data, error } = parseFrontmatter(content);
  if (error) return { problem: error };
  if (!data.name) return { problem: "frontmatter has no name" };
  return { name: data.name, description: data.description ?? "" };
}

/** Reads `<location>/<skill>/SKILL.md` for each skill directory in a skills location. */
export function skillsReader(location: string): ResourceReader {
  return {
    async read(workspaceDir, readText = readAnywhere) {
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
          content = await readText(workspaceDir, path);
        } catch {
          continue; // not a skill directory
        }
        const skill = parseSkill(content);
        if ("problem" in skill) problems.push({ path, message: skill.problem });
        else resources.push({ kind: "skill", ...skill, location, path, content });
      }
      return { resources, problems };
    },
  };
}

export const defaultReaders: ResourceReader[] = KNOWN_SKILL_LOCATIONS.map(skillsReader);

const sameDefinition = (a: Resource, b: Resource) => a.description === b.description && a.content === b.content;

/** Flags names defined differently in more than one place; identical copies are not conflicts. */
export function findConflicts(resources: Resource[]): InventoryConflict[] {
  const byKey = new Map<string, Resource[]>();
  for (const r of resources) {
    const key = `${r.kind}:${r.name}`;
    byKey.set(key, [...(byKey.get(key) ?? []), r]);
  }
  const conflicts: InventoryConflict[] = [];
  for (const group of byKey.values()) {
    if (group.every((r) => sameDefinition(r, group[0]!))) continue;
    conflicts.push({ kind: group[0]!.kind, name: group[0]!.name, paths: group.map((r) => r.path).sort() });
  }
  return conflicts.sort((a, b) => a.name.localeCompare(b.name));
}
