/**
 * Reading and rewriting a skill's `SKILL.md` for Builder mode's skill editor. A skill is edited in place: only its
 * `name:` and `description:` frontmatter lines and its body change; every other line is kept byte for byte. See
 * ADR 0009.
 */

/** What the skill editor shows and saves. */
export interface SkillEditState {
  name: string;
  description: string;
  body: string;
  /** False when the name or description is a multi-line YAML value: the editor can't rewrite it safely. */
  editable: boolean;
  /** Set when `editable` is false, explaining why. */
  reason?: string;
}

const FRONTMATTER_LINE = /^(name|description):\s*(.*)$/;

/** The line's scalar value, or undefined when it is empty (a YAML continuation) or a block scalar (`|`, `>`). */
function simpleValue(line: string): string | undefined {
  const m = FRONTMATTER_LINE.exec(line);
  if (!m) return undefined;
  const raw = m[2]!.trim();
  if (raw === "" || raw.startsWith("|") || raw.startsWith(">")) return undefined;
  return raw.replace(/^(["'])(.*)\1$/, "$2");
}

/** Splits `SKILL.md` content into its frontmatter and body; undefined when the frontmatter isn't `---`-delimited. */
function splitFrontmatter(content: string): { lines: string[]; start: number; end: number } | undefined {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return undefined;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) return undefined;
  return { lines, start: 1, end };
}

/** Reads a skill's SKILL.md content into what the editor needs: its name, description, body, and whether it is safe to rewrite. */
export function readSkillForEdit(content: string): SkillEditState {
  const fm = splitFrontmatter(content);
  if (!fm)
    return {
      name: "",
      description: "",
      body: content,
      editable: false,
      reason: "This file has no frontmatter to edit.",
    };
  const { lines, start, end } = fm;
  const nameLine = lines.slice(start, end).find((l) => /^name:\s*/.test(l));
  const descLine = lines.slice(start, end).find((l) => /^description:\s*/.test(l));
  const name = nameLine ? simpleValue(nameLine) : undefined;
  const description = descLine ? simpleValue(descLine) : "";
  const body = lines.slice(end + 1).join("\n");
  if (nameLine && name === undefined)
    return {
      name: "",
      description: description ?? "",
      body,
      editable: false,
      reason: "Its name spans more than one line.",
    };
  if (descLine && description === undefined)
    return {
      name: name ?? "",
      description: "",
      body,
      editable: false,
      reason: "Its description spans more than one line.",
    };
  return { name: name ?? "", description: description ?? "", body, editable: true };
}

/**
 * Rewrites `content` with a new name, description and body. Only the `name:` and `description:` frontmatter lines
 * change (added after the name line if the file had none); every other frontmatter line is kept byte for byte.
 * Throws if `content` isn't safe to rewrite: check `readSkillForEdit(content).editable` first.
 */
export function writeSkillEdit(content: string, fields: { name: string; description: string; body: string }): string {
  const fm = splitFrontmatter(content);
  if (!fm) throw new Error("This file has no frontmatter to edit.");
  const { lines, start, end } = fm;
  const before = lines.slice(0, start);
  const inner = [...lines.slice(start, end)];
  const nameIdx = inner.findIndex((l) => /^name:\s*/.test(l));
  const descIdx = inner.findIndex((l) => /^description:\s*/.test(l));
  if (nameIdx === -1) inner.unshift(`name: ${fields.name}`);
  else inner[nameIdx] = `name: ${fields.name}`;
  const afterNameIdx = inner.findIndex((l) => /^name:\s*/.test(l));
  if (descIdx === -1) inner.splice(afterNameIdx + 1, 0, `description: ${fields.description}`);
  else inner[descIdx] = `description: ${fields.description}`;
  const frontmatter = [...before, ...inner, "---"];
  const body = fields.body.endsWith("\n") || fields.body === "" ? fields.body : `${fields.body}\n`;
  return `${frontmatter.join("\n")}\n${body}`;
}

/** Whether a skill name is a valid new skill directory name: lowercase letters, digits and hyphens. */
export const VALID_SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Every skills location Telemachus looks for skills in. Browser-safe: the Inventory reader and the editor both use it. */
export const KNOWN_SKILL_LOCATIONS = [".github/skills", ".claude/skills", ".agents/skills"] as const;

/** The empty SKILL.md content for a newly created skill. */
export function newSkillContent(name: string, description: string): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n`;
}
