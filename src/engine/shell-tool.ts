import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { runProcess } from "./process.js";
import { SHELL_TOOL } from "./tool-names.js";

/**
 * Finds a POSIX shell, or undefined. Windows has none by default: Git Bash or WSL's bash must be installed.
 * Platform, environment and file lookup are parameters so every branch can be tested on any host.
 */
export function findPosixShell(
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  if (platform !== "win32") return exists("/bin/sh") ? "/bin/sh" : undefined;
  const gitBash = (root: string | undefined, rel: string) => (root ? win32.join(root, rel) : "");
  const candidates = [
    gitBash(env.ProgramFiles, "Git/bin/bash.exe"),
    gitBash(env["ProgramFiles(x86)"], "Git/bin/bash.exe"),
    gitBash(env.LocalAppData, "Programs/Git/bin/bash.exe"),
    ...(env.PATH ?? env.Path ?? "")
      .split(win32.delimiter)
      .filter(Boolean)
      .map((d) => win32.join(d, "bash.exe")),
  ];
  return candidates.find((c) => c && exists(c));
}

export const MISSING_SHELL_MESSAGE =
  "This Workflow grants the shell Tool or declares a skill with Skill Scripts, but no POSIX shell was found. Install Git Bash or WSL (on Windows) so that `sh` or `bash` is available, then try again.";

/** The shell Tool: runs one command with the Run's worktree as working directory. */
export function createShellTool(worktreeRoot: string, shell: string) {
  return tool((args: { command: string }) => runProcess(shell, ["-c", args.command], { cwd: worktreeRoot }), {
    name: SHELL_TOOL,
    description: "Run a shell command in the Run's worktree. Returns combined output and the exit code.",
    schema: z.object({ command: z.string() }),
  });
}
