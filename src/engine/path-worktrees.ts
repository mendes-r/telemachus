/**
 * The worktrees of a Run's Parallel Paths (ADR 0025): made when the paths start, brought together before the Joining Step,
 * and kept when the Run ends before that. They are listed in the Run's record from before each is made until it is gone,
 * so that whatever stops Telemachus leaves none it doesn't know of.
 */
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, readdir, readlink, realpath, symlink, utimes } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { McpHost } from "./mcp-host.js";
import { mergeSides, type PathConflict, type Side } from "./path-conflicts.js";
import type { RunRecord } from "./runs.js";
import type { Step } from "./workflow-schema.js";
import type { RunWorktree, WorkspaceGit } from "./workspace-git.js";

/** The branch and worktree of one of a Run's Parallel Paths. `baseCommit` is the Run's work when the path started. */
export interface PathWorktree extends RunWorktree {
  /** The path's first Step, which names it. */
  first: string;
  /** Set once the Run's branch holds its work: only its removal is left, or failed. */
  merged?: true;
}

export type RecordWithWorktree = Pick<RunRecord, "id" | "pathWorktrees"> & RunWorktree;

export class PathWorktrees {
  /** By a path's first Step, its MCP servers, from when they are first needed until the path has arrived. */
  private readonly hosts = new Map<string, Promise<McpHost>>();
  /** What is being made or merged. A Run that is cancelled during it waits for it to be over. */
  private busy: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly deps: {
      git: WorkspaceGit;
      record: RecordWithWorktree;
      /** The first Step of every Parallel Path of the Workflow, and of those that work in a worktree of their own. */
      all: readonly string[];
      apart: readonly string[];
      save(): Promise<void>;
      startHost(steps: Step[], dir: string): Promise<McpHost>;
      signal: AbortSignal;
    },
  ) {}

  private alone<T>(work: () => Promise<T>): Promise<T> {
    const done = this.busy.then(work);
    this.busy = done.catch(() => {});
    return done;
  }

  /** Whether a path works in a worktree of its own. */
  has(first: string): boolean {
    return this.deps.apart.includes(first);
  }

  private entry(first: string): PathWorktree {
    const found = (this.deps.record.pathWorktrees ?? []).find((p) => p.first === first && !p.merged);
    if (!found) throw new Error(`The Parallel Path of Step "${first}" has no worktree`);
    return found;
  }

  /** Commits the Run's work and makes a worktree of it for each path, with a copy of what git ignores. */
  start(firsts: readonly string[]): Promise<void> {
    return this.alone(async () => {
      const { git, record, all, signal } = this.deps;
      const baseCommit = await git.commitWork(record, `Run ${record.id}`, { backOnBranch: true });
      const ignored = await git.ignoredIn(record);
      const made: PathWorktree[] = [];
      for (const first of firsts) {
        signal.throwIfAborted();
        // The same place each time, so that a Kept Context finds its files where they were.
        const place = await git.freePathPlace(record.id, all.indexOf(first) + 1, all.length + 1);
        const wt = { first, ...place, baseCommit };
        (record.pathWorktrees ??= []).push(wt);
        await this.deps.save();
        await git.addPathWorktree(wt);
        made.push(wt);
      }
      const from = git.absolute(record.worktree);
      for (const wt of made) await copyIgnored(ignored, from, git.absolute(wt.worktree), signal);
    });
  }

  /** The absolute path of a path's worktree. */
  dir(first: string): string {
    return this.deps.git.absolute(this.entry(first).worktree);
  }

  /** The MCP servers of a path, started in its worktree the first time, and again after a pause of the Run. */
  host(first: string, steps: Step[]): Promise<McpHost> {
    this.deps.signal.throwIfAborted();
    let host = this.hosts.get(first);
    if (!host) this.hosts.set(first, (host = this.deps.startHost(steps, this.dir(first))));
    return host;
  }

  /** A path has reached the Joining Step: its MCP servers write nothing more. */
  async arrived(first: string): Promise<void> {
    const host = this.hosts.get(first);
    this.hosts.delete(first);
    await (await host?.catch(() => undefined))?.stop();
  }

  /**
   * Brings the work of the paths together on the Run's branch, one after the other in the order given, and removes their
   * worktrees and branches. The merges are made in git's object store, and the Run's branch and files move to the result
   * in one step: a Run stopped before that has all its paths as they were.
   */
  join(firsts: readonly string[]): Promise<PathConflict[]> {
    return this.alone(async () => {
      const { git, record } = this.deps;
      const conflicts: PathConflict[] = [];
      const run: Side = {
        commit: await git.commitWork(record, `Run ${record.id}`, { backOnBranch: true }),
        label: "",
      };
      const paths = firsts.map((first) => this.entry(first));
      for (const path of paths) {
        const { first, baseCommit } = path;
        const commit = await git.commitWork(path, `Run ${record.id}, path "${first}"`);
        if (await git.sameFiles(commit, baseCommit)) continue;
        const merge = await mergeSides(git, record, { ...run, label: run.label || "Run" }, { commit, label: first });
        conflicts.push(...merge.conflicts);
        const message = `Run ${record.id}: bring in path "${first}"`;
        run.commit = await git.commitTree(merge.tree, [run.commit, commit], message);
        run.label = run.label ? `${run.label}, ${first}` : first;
      }
      this.deps.signal.throwIfAborted();
      await git.moveOn(record, run.commit);
      for (const path of paths) {
        await git.moveNestedRepositories(path, record);
        path.merged = true;
      }
      await this.deps.save();
      await dropMerged(git, record);
      await this.deps.save();
      return conflicts;
    });
  }

  /** Stops the MCP servers of the paths, and settles once nothing is being made or merged. */
  async settled(): Promise<void> {
    await Promise.all([...this.hosts.keys()].map((first) => this.arrived(first)));
    await this.busy;
  }

  /** The Run finished or paused, and has settled: commits what each path has. */
  async stop({ paused }: { paused: boolean }): Promise<void> {
    await keepPaths(this.deps.git, this.deps.record, { paused });
  }
}

const listed = (record: RecordWithWorktree, paths: PathWorktree[]) => {
  if (paths.length > 0) record.pathWorktrees = paths;
  else delete record.pathWorktrees;
};

/** Removes the paths whose work the Run's branch holds. One that can't be removed stays listed, to go with the Run. */
async function dropMerged(git: WorkspaceGit, record: RecordWithWorktree): Promise<void> {
  const left: PathWorktree[] = [];
  for (const path of record.pathWorktrees ?? []) {
    if (
      !path.merged ||
      !(await git.removePath(path).then(
        () => true,
        () => false,
      ))
    )
      left.push(path);
  }
  listed(record, left);
}

/**
 * Commits the work of a Run's paths on their branches, once nothing works in them any more. When the Run is over, those
 * that hold nothing the Run's branch doesn't are removed: merged just before it stopped, or without a change.
 */
export async function keepPaths(
  git: WorkspaceGit,
  record: RecordWithWorktree,
  { paused }: { paused: boolean },
): Promise<void> {
  const made: PathWorktree[] = [];
  for (const path of record.pathWorktrees ?? []) {
    // Listed, but Telemachus stopped before it was made.
    if (!(await git.pathExists(path))) continue;
    made.push(path);
    if (path.merged) continue;
    try {
      const commit = await git.commitWork(path, `Run ${record.id}, path "${path.first}"`);
      if (!paused && (await git.holds(`refs/heads/${record.branch}`, commit))) path.merged = true;
    } catch {
      // What could not be committed is still in the worktree, which is kept.
    }
  }
  listed(record, made);
  if (!paused) await dropMerged(git, record);
}

/** Removes the worktrees and branches of all of a Run's paths. */
export async function discardPaths(git: WorkspaceGit, record: RecordWithWorktree): Promise<void> {
  for (const path of [...(record.pathWorktrees ?? [])]) {
    await git.removePath(path);
    listed(
      record,
      record.pathWorktrees!.filter((p) => p !== path),
    );
  }
}

/** How many files are copied at once. */
const COPIES = 32;

/**
 * Copies files and folders that git ignores from the Run's worktree into a path's, as clones where the file system can
 * make them. Left out are what Telemachus keeps for itself, worktrees of git's, which would share their state with the
 * copy, and what is not a file, such as a socket.
 */
async function copyIgnored(paths: readonly string[], from: string, to: string, signal: AbortSignal): Promise<void> {
  // The Workspace's own path may lead through a link, and a program names a file by the path behind it.
  const roots = [from, await realpath(from)];
  let free = COPIES;
  const waiting: (() => void)[] = [];
  const inTurn = async (copy: () => Promise<void>) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      await copy();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
  const copy = async (path: string): Promise<void> => {
    signal.throwIfAborted();
    if (basename(path) === ".telemachus") return;
    const [source, target] = [join(from, path), join(to, path)];
    const found = await lstat(source).catch(() => undefined);
    // Gone since it was listed: a temporary file of something still running.
    if (!found) return;
    if (found.isSymbolicLink()) return copyLink(source, target, roots, to);
    const mode = found.mode & 0o7777;
    if (found.isDirectory()) {
      const names = await readdir(source);
      if (names.includes(".git") && !(await lstat(join(source, ".git"))).isDirectory()) return;
      // Written into before it gets its own mode, which may forbid that.
      await mkdir(target, { recursive: true, mode: mode | 0o700 });
      const copied = await Promise.allSettled(names.map((name) => copy(join(path, name))));
      const failed = copied.find((c) => c.status === "rejected");
      if (failed) throw failed.reason;
      await chmod(target, mode);
    } else if (found.isFile())
      await inTurn(async () => {
        await copyFile(source, target, constants.COPYFILE_FICLONE);
        // Tools that build only what is out of date go by the times.
        await utimes(target, found.atime, found.mtime);
      });
  };
  for (const path of paths) {
    if (path.split("/").includes(".telemachus")) continue;
    await mkdir(dirname(join(to, path)), { recursive: true });
    await copy(path);
  }
}

/** Copies a link as a link. One that leads into the Run's worktree by its full path leads to the same place in the copy. */
async function copyLink(source: string, target: string, roots: readonly string[], to: string): Promise<void> {
  const leads = await readlink(source);
  const root = isAbsolute(leads) ? roots.find((r) => leads === r || leads.startsWith(r + sep)) : undefined;
  await symlink(root === undefined ? leads : join(to, relative(root, leads)), target);
}
