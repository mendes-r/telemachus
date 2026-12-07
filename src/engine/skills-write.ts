import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EngineError } from "./runs.js";
import { KNOWN_SKILL_LOCATIONS } from "./resources.js";
import { newSkillContent, readSkillForEdit, VALID_SKILL_NAME, writeSkillEdit } from "./skill-editing.js";

/**
 * Writes a skill's SKILL.md in place with a new name, description and body, keeping every other frontmatter
 * line byte for byte. See ADR 0009. Throws `skill-not-editable` for a multi-line name or description.
 */
export async function saveSkill(
  workspaceDir: string,
  path: string,
  fields: { name: string; description: string; body: string },
): Promise<void> {
  const abs = join(workspaceDir, path);
  let current: string;
  try {
    current = await readFile(abs, "utf8");
  } catch {
    throw new EngineError("unknown-skill", `No skill file "${path}"`);
  }
  const state = readSkillForEdit(current);
  if (!state.editable) throw new EngineError("skill-not-editable", state.reason ?? `"${path}" can't be edited here`);
  await writeFile(abs, writeSkillEdit(current, fields));
}

/** Other files in a skill's folder, relative to the Workspace root, POSIX separators, sorted. Never SKILL.md itself. */
export async function skillSiblingFiles(workspaceDir: string, skillPath: string): Promise<string[]> {
  const dir = skillPath.replace(/\/SKILL\.md$/, "");
  let names: string[];
  try {
    names = (await readdir(join(workspaceDir, dir), { withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    return [];
  }
  return names
    .filter((n) => n !== "SKILL.md")
    .sort()
    .map((n) => `${dir}/${n}`);
}

/** Whether a skill of this name already exists in any known skills location. */
async function nameTaken(workspaceDir: string, name: string): Promise<boolean> {
  for (const location of KNOWN_SKILL_LOCATIONS) {
    try {
      await readFile(join(workspaceDir, location, name, "SKILL.md"));
      return true;
    } catch {
      // not here
    }
  }
  return false;
}

/** The first known skills location the Workspace already has a skill in, or `.agents/skills` if it has none. */
export async function defaultSkillLocation(workspaceDir: string): Promise<string> {
  for (const location of KNOWN_SKILL_LOCATIONS) {
    try {
      const entries = await readdir(join(workspaceDir, location), { withFileTypes: true });
      if (entries.some((e) => e.isDirectory())) return location;
    } catch {
      // the location doesn't exist yet
    }
  }
  return ".agents/skills";
}

/**
 * Creates `<location>/<name>/SKILL.md` with an empty body. Refuses an invalid name, a location that isn't known, a
 * folder that already exists there, or a skill of that name in any known location.
 */
export async function createSkill(
  workspaceDir: string,
  fields: { name: string; description: string; location?: string },
): Promise<{ path: string; location: string }> {
  const name = fields.name.trim();
  if (!VALID_SKILL_NAME.test(name))
    throw new EngineError(
      "invalid-skill-name",
      `"${name}" is not a valid skill name: use only lowercase letters, digits and hyphens`,
    );
  const location = fields.location ?? (await defaultSkillLocation(workspaceDir));
  if (!(KNOWN_SKILL_LOCATIONS as readonly string[]).includes(location))
    throw new EngineError("invalid-skill-location", `"${location}" is not a known skills location`);
  const dir = join(workspaceDir, location, name);
  const exists = await readdir(dir)
    .then(() => true)
    .catch(() => false);
  if (exists) throw new EngineError("skill-exists", `"${location}/${name}" already exists`);
  if (await nameTaken(workspaceDir, name))
    throw new EngineError("skill-exists", `A skill named "${name}" already exists`);
  await mkdir(dir, { recursive: true });
  const path = `${location}/${name}/SKILL.md`;
  await writeFile(join(workspaceDir, path), newSkillContent(name, fields.description.trim()));
  return { path, location };
}
