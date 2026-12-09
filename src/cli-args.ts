import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

export const USAGE = `Usage: telemachus [workspace]

Starts Telemachus on a Workspace (a git repository with at least one commit) and opens it in your browser.
The Workspace is the current folder unless you name one.

Options:
  -h, --help     Show this help
  -v, --version  Show the version

Environment:
  PORT                 Port to serve on (default: a free one)
  TELEMACHUS_NO_OPEN   Set to 1 to not open the browser
  LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY   Send traces to Langfuse
`;

/** What the command line asks for: help, the version, or a start on a Workspace folder. */
export type CliRequest =
  { kind: "help" } | { kind: "version" } | { kind: "start"; workspaceDir: string } | { kind: "error"; message: string };

export function parseCliArgs(argv: string[], cwd: string): CliRequest {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" } },
    });
  } catch (e) {
    return { kind: "error", message: (e as Error).message };
  }
  if (parsed.values.help) return { kind: "help" };
  if (parsed.values.version) return { kind: "version" };
  if (parsed.positionals.length > 1) return { kind: "error", message: "Name at most one Workspace folder." };
  return { kind: "start", workspaceDir: resolve(cwd, parsed.positionals[0] ?? ".") };
}

/** Why `dir` can't be a Workspace, in words for the person who started Telemachus, or undefined if it can. */
export function workspaceProblem(dir: string): string | undefined {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return `${dir} is not a folder.`;
  const git = (...args: string[]) => {
    try {
      execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  if (!git("rev-parse", "--git-dir"))
    return `${dir} is not a git repository. Telemachus needs one: run \`git init\` there and make a first commit.`;
  if (!git("rev-parse", "--verify", "--quiet", "HEAD"))
    return `${dir} has no commit yet. Make a first commit, so each Run has something to branch from.`;
  return undefined;
}
