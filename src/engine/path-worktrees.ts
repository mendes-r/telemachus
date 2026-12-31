/**
 * The worktrees of a Run's Parallel Paths (ADR 0025): made when the paths start, brought together before the Joining Step,
 * and kept when the Run ends before that. They are listed in the Run's record from before each is made until it is gone,
 * so that whatever stops Telemachus leaves none it doesn't know of.
 */
import type { McpHost } from "./mcp-host.js";
import { mergeSides, type PathConflict, type Side } from "./path-conflicts.js";
import { changedNested, settleNested, type NestedWork } from "./nested-repositories.js";
import type { RunRecord } from "./runs.js";
import type { Step } from "./workflow-schema.js";
import type { RunWorktree, WorktreeGit } from "./worktree-git.js";

/** The branch and worktree of one of a Run's Parallel Paths. `baseCommit` is the Run's work when the path started. */
export interface PathWorktree extends RunWorktree {
  /** The path's first Step, which names it. */
  first: string;
  /** By nested repository it was given, what told its state then (`nestedStates`). Absent when there was none. */
  nested?: Record<string, string>;
  /**
   * Of a path that ended before joining: the nested repositories in which it changed something. That is only in its
   * worktree, as git keeps none of their files.
   */
  onlyInWorktree?: string[];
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
      git: WorktreeGit;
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

  private find(first: string): PathWorktree | undefined {
    return this.deps.record.pathWorktrees?.find((p) => p.first === first && !p.merged);
  }

  private entry(first: string): PathWorktree {
    const found = this.find(first);
    if (!found) throw new Error(`The Parallel Path of Step "${first}" has no worktree`);
    return found;
  }

  /** Commits the Run's work and makes a worktree of it for each path, with a copy of what git keeps no files of. */
  async start(firsts: readonly string[]): Promise<void> {
    if (firsts.length === 0) return;
    return this.alone(async () => {
      const { git, record, all, signal } = this.deps;
      const baseCommit = await git.commitWork(record, `Run ${record.id}`, { backOnBranch: true });
      const ignored = await git.ignoredIn(record);
      const states = Object.entries(await git.nestedStates(record, await git.nestedIn(record))).filter(([, s]) => s);
      const made: PathWorktree[] = [];
      for (const first of firsts) {
        signal.throwIfAborted();
        // The same place each time, so that a Kept Context finds its files where they were.
        const place = await git.freePathPlace(record.id, all.indexOf(first) + 1, all.length + 1);
        const nested = states.length > 0 ? { nested: Object.fromEntries(states) } : {};
        const wt = { first, ...place, baseCommit, ...nested };
        (record.pathWorktrees ??= []).push(wt);
        await this.deps.save();
        await git.addPathWorktree(wt);
        made.push(wt);
      }
      for (const wt of made) {
        await git.copyInto(wt, record, ignored, signal);
        signal.throwIfAborted();
        await git.placeNested(
          record,
          wt,
          states.map(([path]) => ({ path, as: path })),
        );
      }
    });
  }

  /**
   * Makes the worktree of a path that has started and has none. The Run's own is still as it was at the start: until the
   * paths join, nothing changes it.
   */
  async ensure(first: string): Promise<void> {
    if (!this.find(first)) await this.start([first]);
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
   * Brings the work of the paths that have a worktree together on the Run's branch, one after the other in the order
   * given, and removes their worktrees and branches. The merges are made in git's object store, and the Run's branch and
   * files move to the result in one step: a Run stopped before that has all its paths as they were. Nested repositories
   * follow.
   */
  async join(firsts: readonly string[]): Promise<PathConflict[]> {
    const paths = firsts.flatMap((first) => this.find(first) ?? []);
    if (paths.length === 0) return [];
    return this.alone(async () => {
      const { git, record } = this.deps;
      const conflicts: PathConflict[] = [];
      const run: Side = {
        commit: await git.commitWork(record, `Run ${record.id}`, { backOnBranch: true }),
        label: "",
      };
      const works: (NestedWork & { commit: string })[] = [];
      for (const path of paths) {
        const commit = await git.commitWork(path, `Run ${record.id}, path "${path.first}"`);
        works.push({ path, commit, changes: await changedNested(git, path, commit) });
      }
      const nested = [...new Set(works.flatMap(({ changes }) => [...changes.keys()]))];
      const before = run.commit;
      for (const { path, commit } of works) {
        const { first, baseCommit } = path;
        if (await git.sameFiles(commit, baseCommit)) continue;
        const ours = { ...run, label: run.label || "Run" };
        const merge = await mergeSides(git, record, ours, { commit, label: first }, nested);
        conflicts.push(...merge.conflicts);
        const message = `Run ${record.id}: bring in path "${first}"`;
        run.commit = await git.commitTree(merge.tree, [run.commit, commit], message);
        run.label = run.label ? `${run.label}, ${first}` : first;
      }
      const settled = await settleNested(git, record, works, before, run.commit);
      conflicts.push(...settled.conflicts);
      if (!(await git.sameFiles(run.commit, settled.tree)))
        run.commit = await git.commitTree(settled.tree, [run.commit], `Run ${record.id}: bring in nested repositories`);
      this.deps.signal.throwIfAborted();
      // Each path has its own copy until it is removed, so a Run stopped in here has lost nothing.
      await git.placeNested(
        record,
        record,
        settled.cleared.map((as) => ({ as })),
      );
      await git.moveOn(record, run.commit);
      for (const { path } of works) {
        await git.placeNested(path, record, settled.places.get(path) ?? []);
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
async function dropMerged(git: WorktreeGit, record: RecordWithWorktree): Promise<void> {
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
  git: WorktreeGit,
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
      const nested = [...(await changedNested(git, path, commit)).keys()];
      if (nested.length > 0) path.onlyInWorktree = nested;
      else delete path.onlyInWorktree;
      if (!paused && nested.length === 0 && (await git.holds(`refs/heads/${record.branch}`, commit)))
        path.merged = true;
    } catch {
      // What could not be committed is still in the worktree, which is kept.
    }
  }
  listed(record, made);
  if (!paused) await dropMerged(git, record);
}

/** Removes the worktrees and branches of all of a Run's paths. */
export async function discardPaths(git: WorktreeGit, record: RecordWithWorktree): Promise<void> {
  for (const path of [...(record.pathWorktrees ?? [])]) {
    await git.removePath(path);
    listed(
      record,
      record.pathWorktrees!.filter((p) => p !== path),
    );
  }
}
