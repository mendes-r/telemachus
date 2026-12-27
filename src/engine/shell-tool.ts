import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import type { Confinement } from "./confinement.js";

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
  "This Workflow grants a shell tool, but no POSIX shell was found. Install Git Bash or WSL (on Windows) so that `sh` or `bash` is available, then try again.";

const TIMEOUT_MS = 120_000;
const MAX_OUTPUT = 30_000;

export interface ShellOptions {
  /** Aborted when the Run is cancelled: the command it is running is ended with it. */
  signal?: AbortSignal;
  /** What a Trial's commands are launched through. */
  trial?: Confinement["wrap"];
}

/**
 * How a process with a group to itself is ended, with everything it started that is still in the group. What detached
 * itself from the group is not reached.
 */
export const killGroup = (child: ChildProcess) => () => {
  try {
    if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {
    // Already gone.
  }
};

/** Ends each command that is running. They don't get the terminal's Ctrl-C, so Telemachus ends them when it exits. */
export const running = new Set<() => void>();
process.on("exit", () => running.forEach((kill) => kill()));

/** How long the pipes of a command that has ended are waited for, when something it left behind still holds them. */
export const DRAIN_MS = 1000;

/**
 * The shell tool: runs one command with the Run's worktree as working directory. A command has a process group to
 * itself, so that nothing it started goes on once it has run over time or its Run was cancelled. What a command leaves
 * in the background when it ends goes on in an ordinary Run, for later commands to use, but is ended in a Trial.
 */
export function createShellTool(worktreeRoot: string, shell: string, { signal, trial }: ShellOptions = {}) {
  return tool(
    (args: { command: string }) =>
      new Promise<string>((done) => {
        const launch = trial?.(shell, ["-c", args.command], { cwd: worktreeRoot });
        const grouped = process.platform !== "win32";
        const child = spawn(launch?.command ?? shell, launch?.args ?? ["-c", args.command], {
          cwd: worktreeRoot,
          stdio: ["ignore", "pipe", "pipe"],
          detached: grouped,
          ...(launch ? { env: launch.env } : {}),
        });
        const kill = killGroup(child);
        let output = "";
        const collect = (b: Buffer) => {
          if (output.length <= MAX_OUTPUT) output += b.toString("utf8");
        };
        child.stdout.on("data", collect);
        child.stderr.on("data", collect);
        const timer = setTimeout(kill, TIMEOUT_MS);
        running.add(kill);
        signal?.addEventListener("abort", kill, { once: true });
        if (signal?.aborted) kill();
        if (trial && grouped)
          child.on("exit", () => {
            kill();
            setTimeout(() => {
              child.stdout.destroy();
              child.stderr.destroy();
            }, DRAIN_MS).unref();
          });
        const finish = (note: string) => {
          clearTimeout(timer);
          running.delete(kill);
          signal?.removeEventListener("abort", kill);
          const text = output.length > MAX_OUTPUT ? `${output.slice(0, MAX_OUTPUT)}\n[output truncated]` : output;
          done(`${text}${text && !text.endsWith("\n") ? "\n" : ""}${note}`);
        };
        child.on("error", (e) => finish(`Error: ${e.message}`));
        child.on("close", (code, killedBy) =>
          finish(killedBy ? `Killed by ${killedBy} (timeout ${TIMEOUT_MS / 1000}s)` : `Exit code: ${code}`),
        );
      }),
    {
      name: "run_command",
      description: "Run a shell command in the Run's worktree. Returns combined output and the exit code.",
      schema: z.object({ command: z.string() }),
    },
  );
}
