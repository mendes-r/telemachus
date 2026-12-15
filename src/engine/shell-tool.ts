import { spawn } from "node:child_process";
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

/** What holds a Trial's commands. */
export interface TrialShell {
  wrap: Confinement["wrap"];
  /** Aborted when the Run is cancelled: its commands are ended with it. */
  signal: AbortSignal | undefined;
}

/** How long the pipes of a command that has ended are waited for, when something it left behind still holds them. */
const DRAIN_MS = 1000;

/**
 * The shell tool: runs one command with the Run's worktree as working directory. A Trial's command has a process group
 * to itself, so that nothing it started goes on writing once it has ended, run over time, or its Run was cancelled.
 */
export function createShellTool(worktreeRoot: string, shell: string, trial?: TrialShell) {
  return tool(
    (args: { command: string }) =>
      new Promise<string>((done) => {
        const launch = trial?.wrap(shell, ["-c", args.command], { cwd: worktreeRoot });
        const grouped = !!trial && process.platform !== "win32";
        const child = spawn(launch?.command ?? shell, launch?.args ?? ["-c", args.command], {
          cwd: worktreeRoot,
          stdio: ["ignore", "pipe", "pipe"],
          detached: grouped,
          ...(launch ? { env: launch.env } : {}),
        });
        const kill = () => {
          try {
            if (grouped && child.pid) process.kill(-child.pid, "SIGKILL");
            else child.kill("SIGKILL");
          } catch {
            // Already gone.
          }
        };
        let output = "";
        const collect = (b: Buffer) => {
          if (output.length <= MAX_OUTPUT) output += b.toString("utf8");
        };
        child.stdout.on("data", collect);
        child.stderr.on("data", collect);
        const timer = setTimeout(kill, TIMEOUT_MS);
        trial?.signal?.addEventListener("abort", kill, { once: true });
        if (trial?.signal?.aborted) kill();
        if (grouped)
          child.on("exit", () => {
            kill();
            setTimeout(() => {
              child.stdout.destroy();
              child.stderr.destroy();
            }, DRAIN_MS).unref();
          });
        const finish = (note: string) => {
          clearTimeout(timer);
          trial?.signal?.removeEventListener("abort", kill);
          const text = output.length > MAX_OUTPUT ? `${output.slice(0, MAX_OUTPUT)}\n[output truncated]` : output;
          done(`${text}${text && !text.endsWith("\n") ? "\n" : ""}${note}`);
        };
        child.on("error", (e) => finish(`Error: ${e.message}`));
        child.on("close", (code, signal) =>
          finish(signal ? `Killed by ${signal} (timeout ${TIMEOUT_MS / 1000}s)` : `Exit code: ${code}`),
        );
      }),
    {
      name: "run_command",
      description: "Run a shell command in the Run's worktree. Returns combined output and the exit code.",
      schema: z.object({ command: z.string() }),
    },
  );
}
