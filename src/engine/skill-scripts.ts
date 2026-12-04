import { open, readdir, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { runProcess } from "./process.js";
import type { InventoryProblem } from "./resources.js";

/** An executable file directly in a skill's `scripts` folder. */
export interface SkillScript {
  name: string;
  /** Path relative to the Workspace root, POSIX separators. */
  path: string;
}

/** Windows has no executable bit, so there a shebang marks a script as executable. */
export async function isExecutableFile(file: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (platform !== "win32") return ((await stat(file)).mode & 0o111) !== 0;
  const handle = await open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(2), 0, 2, 0);
    return buffer.toString("latin1", 0, bytesRead) === "#!";
  } finally {
    await handle.close();
  }
}

/**
 * The Skill Scripts of the skill in `skillDir` (relative to the Workspace root), sorted by name, and a problem for each
 * file directly in `scripts` that can't be one.
 */
export async function readSkillScripts(
  workspaceDir: string,
  skillDir: string,
): Promise<{ scripts: SkillScript[]; problems: InventoryProblem[] }> {
  const scripts: SkillScript[] = [];
  const problems: InventoryProblem[] = [];
  let names: string[];
  let root: string;
  try {
    names = (await readdir(join(workspaceDir, skillDir, "scripts"))).sort();
    root = await realpath(join(workspaceDir, skillDir));
  } catch {
    return { scripts, problems };
  }
  for (const name of names) {
    const path = `${skillDir}/scripts/${name}`;
    const file = join(workspaceDir, path);
    try {
      if (!(await realpath(file)).startsWith(root + sep))
        problems.push({ path, message: "not a Skill Script: it resolves outside the skill's folder" });
      else if (!(await stat(file)).isFile())
        continue; // helper modules live in subfolders
      else if (!(await isExecutableFile(file)))
        problems.push({ path, message: "not a Skill Script: the file is not executable" });
      else scripts.push({ name, path });
    } catch {
      continue; // a broken link, or a file that vanished mid-scan
    }
  }
  return { scripts, problems };
}

/**
 * How to start a script. It is started directly, honouring its shebang; on Windows it is launched through the POSIX
 * shell, with the arguments as positional parameters so that no shell ever interprets them.
 */
export function scriptCommand(
  file: string,
  args: string[],
  shell: string,
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[]; env?: NodeJS.ProcessEnv } {
  if (platform !== "win32") return { file, args };
  return {
    file: shell,
    args: ["-c", 'exec "$0" "$@"', file.replaceAll("\\", "/"), ...args],
    // Stops Git Bash from expanding wildcards in arguments or rewriting those that look like paths.
    env: { ...process.env, MSYS: "noglob", MSYS_NO_PATHCONV: "1", MSYS2_ARG_CONV_EXCL: "*" },
  };
}

/** A skill that is in the Step's context, with the scripts it brings. */
export interface ScriptedSkill {
  name: string;
  scripts: SkillScript[];
}

export const RUN_SCRIPT_TOOL = "run_script";

/** The line telling the model which Skill Scripts come with a skill's content; empty when it has none. */
export const scriptNames = (skill: ScriptedSkill): string =>
  skill.scripts.length === 0
    ? ""
    : `Skill Scripts of "${skill.name}" (call them with the ${RUN_SCRIPT_TOOL} tool): ${skill.scripts.map((s) => s.name).join(", ")}`;

/**
 * The `run_script` Tool. Limits are enforced here: only a discovered script of a skill in `inContext()` runs, names
 * are matched exactly, and no path is built from what the model says. The script comes from the Workspace's own
 * skill folder; the Run's worktree is only its working directory.
 */
export function createRunScriptTool(options: {
  workspaceDir: string;
  worktreeRoot: string;
  shell: string;
  inContext(): ScriptedSkill[];
  /** The Step's Available Skills that aren't loaded yet. */
  loadable(): ScriptedSkill[];
}) {
  const find = (skill: unknown, script: unknown) =>
    options
      .inContext()
      .find((k) => k.name === skill)
      ?.scripts.find((s) => s.name === script);
  const refusal = (args: { skill?: unknown; script?: unknown }): string | undefined => {
    if (find(args.skill, args.script)) return undefined;
    const allowed = options.inContext().flatMap((k) => k.scripts.map((s) => `${k.name}: ${s.name}`));
    const refused = `Refused: "${String(args.script)}" of skill "${String(args.skill)}" is not a Skill Script this Step may call.`;
    const unloaded = options.loadable().filter((k) => k.scripts.length > 0);
    // Script names stay hidden until their skill is loaded; the way to recover is to load it.
    const toLoad = unloaded.some((k) => k.name === args.skill)
      ? unloaded.filter((k) => k.name === args.skill)
      : unloaded;
    const hint =
      toLoad.length > 0
        ? `Load a skill with the load_skill tool to call its Skill Scripts: ${toLoad.map((k) => `"${k.name}"`).join(", ")}.`
        : "";
    const may = allowed.length > 0 ? `It may call (skill: script): ${allowed.join(", ")}.` : "";
    return [refused, hint, may || (hint ? "" : "It may call (skill: script): none.")].filter(Boolean).join(" ");
  };
  const runScript = tool(
    async ({ skill, script, args = [] }: { skill: string; script: string; args?: string[] }) => {
      const found = find(skill, script);
      if (!found) return refusal({ skill, script })!;
      const command = scriptCommand(resolve(options.workspaceDir, found.path), args, options.shell);
      return runProcess(command.file, command.args, {
        cwd: options.worktreeRoot,
        ...(command.env ? { env: command.env } : {}),
      });
    },
    {
      name: RUN_SCRIPT_TOOL,
      description:
        "Run a Skill Script in the Run's worktree. `args` reach the script exactly as given; no shell interprets them. Returns combined output and the exit code.",
      schema: z.object({ skill: z.string(), script: z.string(), args: z.array(z.string()).optional() }),
    },
  );
  return { tool: runScript, refusal };
}
