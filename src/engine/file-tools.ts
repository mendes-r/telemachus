import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { isGitName } from "./git-name.js";

export interface FileAccess {
  write: boolean;
  /** Globs relative to the worktree root. */
  paths: string[];
}

/** `**` crosses directories, `*` and `?` stay within one path segment. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

class Refusal extends Error {}
const MAX_SEARCH_RESULTS = 200;

/**
 * Built-in file tools limited to one worktree and a set of path patterns. Limits are enforced here,
 * in Telemachus's own code, never by asking the model to behave. A refusal is returned to the model
 * as the tool's result, starting with "Refused:".
 */
export function createFileTools(worktreeRoot: string, access: FileAccess) {
  const matchers = access.paths.map(globToRegExp);
  const allowed = (rel: string) => matchers.some((m) => m.test(rel));

  /** Returns the absolute path and worktree-relative POSIX path, or throws a Refusal. */
  async function checked(path: string): Promise<{ abs: string; rel: string }> {
    const root = await realpath(worktreeRoot);
    const abs = resolve(root, path);
    const rel = relative(root, abs).split(sep).join("/");
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel))
      throw new Refusal(`"${path}" is outside the Run's worktree`);
    // At any depth: git runs commands that the configuration of a repository in here names, outside any sandbox.
    const refuseGits = (inside: string) => {
      if (inside.split(sep).some(isGitName)) throw new Refusal(`"${path}" is git metadata`);
    };
    refuseGits(relative(root, abs));
    // Symlinks must not lead out of the worktree: resolve the deepest existing ancestor.
    let probe = abs;
    for (;;) {
      try {
        const real = await realpath(probe);
        if (real !== root && !real.startsWith(root + sep))
          throw new Refusal(`"${path}" leads outside the Run's worktree`);
        refuseGits(relative(root, real));
        break;
      } catch (e) {
        if (e instanceof Refusal) throw e;
        // A link to what is not there yet resolves to nothing, and writing through it would make that file.
        if ((await lstat(probe).catch(() => undefined))?.isSymbolicLink())
          throw new Refusal(`"${path}" is a link that leads nowhere`);
        const parent = dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }
    if (!allowed(rel)) throw new Refusal(`"${rel}" is outside this Step's allowed paths (${access.paths.join(", ")})`);
    return { abs, rel };
  }

  const guarded =
    <A>(fn: (args: A) => Promise<string>) =>
    async (args: A): Promise<string> => {
      try {
        return await fn(args);
      } catch (e) {
        if (e instanceof Refusal) return `Refused: ${e.message}`;
        return `Error: ${e instanceof Error ? e.message : String(e)}`;
      }
    };

  const readFileTool = tool(
    guarded(async ({ path }: { path: string }) => readFile((await checked(path)).abs, "utf8")),
    {
      name: "read_file",
      description: "Read a text file in the Run's worktree.",
      schema: z.object({ path: z.string().describe("Path relative to the worktree root") }),
    },
  );

  async function* walk(dirRel: string): AsyncGenerator<string> {
    const entries = await readdir(join(worktreeRoot, dirRel), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (isGitName(entry.name)) continue;
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) yield* walk(rel);
      else if (entry.isFile()) yield rel; // symlinks are neither followed nor listed
    }
  }

  const searchTool = tool(
    guarded(async ({ pattern }: { pattern: string }) => {
      let re: RegExp;
      try {
        re = new RegExp(pattern);
      } catch {
        throw new Error(`"${pattern}" is not a valid regular expression`);
      }
      const hits: string[] = [];
      for await (const rel of walk("")) {
        if (!allowed(rel)) continue;
        const lines = (await readFile(join(worktreeRoot, rel), "utf8").catch(() => "")).split("\n");
        for (let i = 0; i < lines.length && hits.length < MAX_SEARCH_RESULTS; i++)
          if (re.test(lines[i])) hits.push(`${rel}:${i + 1}:${lines[i]}`);
        if (hits.length >= MAX_SEARCH_RESULTS) break;
      }
      return hits.length > 0 ? hits.join("\n") : "No matches.";
    }),
    {
      name: "search",
      description: "Search file contents in the Run's worktree with a regular expression. Lists path:line:text.",
      schema: z.object({ pattern: z.string().describe("JavaScript regular expression") }),
    },
  );

  const writeFileTool = tool(
    guarded(async ({ path, content }: { path: string; content: string }) => {
      const { abs, rel } = await checked(path);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, content);
      return `Wrote ${rel}`;
    }),
    {
      name: "write_file",
      description: "Create or overwrite a file in the Run's worktree.",
      schema: z.object({ path: z.string(), content: z.string() }),
    },
  );

  const editFileTool = tool(
    guarded(async ({ path, old_string, new_string }: { path: string; old_string: string; new_string: string }) => {
      const { abs, rel } = await checked(path);
      const text = await readFile(abs, "utf8");
      const count = text.split(old_string).length - 1;
      if (old_string === "" || count !== 1)
        throw new Error(`old_string must occur exactly once in ${rel} (found ${count})`);
      await writeFile(
        abs,
        text.replace(old_string, () => new_string),
      );
      return `Edited ${rel}`;
    }),
    {
      name: "edit_file",
      description: "Replace one exact occurrence of old_string with new_string in a file.",
      schema: z.object({ path: z.string(), old_string: z.string(), new_string: z.string() }),
    },
  );

  return access.write ? [readFileTool, searchTool, writeFileTool, editFileTool] : [readFileTool, searchTool];
}
