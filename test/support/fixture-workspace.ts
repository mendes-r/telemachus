import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const FIXTURE_MCP_SERVER = new URL("./fixture-mcp-server.mjs", import.meta.url).pathname;

/** A stdio MCP server entry (config-file shape) that starts the fixture server exposing `tools`. */
export const fixtureServer = (...tools: string[]) => ({
  command: process.execPath,
  args: [FIXTURE_MCP_SERVER, ...tools],
});

export interface FixtureWorkspace {
  dir: string;
  /** Writes files (path -> content) into the Workspace, without committing them. */
  write(files: Record<string, string>): void;
  cleanup(): void;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });

/** Creates a temporary git repo containing `files` (path -> content), committed on `main`. */
export function createFixtureWorkspace(files: Record<string, string> = {}): FixtureWorkspace {
  const dir = mkdtempSync(join(tmpdir(), "telemachus-ws-"));
  git(dir, "init", "-b", "main");
  const write = (files: Record<string, string>) => {
    for (const [rel, content] of Object.entries(files)) {
      const abs = join(dir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
  };
  write(files);
  git(dir, "add", "-A");
  git(dir, "commit", "--allow-empty", "-m", "fixture");
  return { dir, write, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
