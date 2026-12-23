import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** Without the maintenance a commit starts in the background, which would change the folder while it is copied. */
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "maintenance.auto=false", ...args], {
    cwd,
    stdio: "pipe",
  });

/** Everything in a folder, held in memory: its folders, and its files by path. */
interface Snapshot {
  folders: string[];
  files: [path: string, content: Buffer][];
}

function snapshotOf(dir: string): Snapshot {
  const found: Snapshot = { folders: [], files: [] };
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        found.folders.push(path);
        walk(path);
      } else found.files.push([path, readFileSync(join(dir, path))]);
    }
  };
  walk("");
  return found;
}

const snapshots = new Map<string, Snapshot>();

/**
 * Makes a new Workspace what `build` makes of an empty folder. A Workspace built before in this test file from the same
 * `from` is copied instead, which starts no git process: `build` must depend on nothing else.
 */
export function builtOnce(from: unknown, build: (ws: FixtureWorkspace) => Promise<void>): Promise<FixtureWorkspace>;
export function builtOnce(from: unknown, build: (ws: FixtureWorkspace) => void): FixtureWorkspace;
export function builtOnce(from: unknown, build: (ws: FixtureWorkspace) => void | Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "telemachus-ws-"));
  const ws: FixtureWorkspace = {
    dir,
    write: (files) => {
      for (const [rel, content] of Object.entries(files)) {
        const abs = join(dir, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
  const key = JSON.stringify(from);
  const kept = snapshots.get(key);
  if (kept) {
    for (const folder of kept.folders) mkdirSync(join(dir, folder));
    for (const [path, content] of kept.files) writeFileSync(join(dir, path), content);
  }
  const keep = () => {
    snapshots.set(key, snapshotOf(dir));
    return ws;
  };
  const building = kept ? undefined : build(ws);
  if (building) return building.then(keep);
  return kept ? ws : keep();
}

/** Creates a temporary git repo containing `files` (path -> content), committed on `main`. */
export function createFixtureWorkspace(files: Record<string, string> = {}): FixtureWorkspace {
  return builtOnce(["workspace", files], (ws) => initialise(ws, files));
}

/** Makes the folder of a new Workspace a git repo containing `files`, committed on `main`. */
export function initialise({ dir, write }: FixtureWorkspace, files: Record<string, string>): void {
  git(dir, "init", "--template=", "-b", "main");
  write(files);
  git(dir, "add", "-A");
  git(dir, "commit", "--allow-empty", "-m", "fixture");
}
