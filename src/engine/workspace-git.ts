import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  runBranch,
  runWorktree,
  WorktreeGit,
  WORKTREES_DIR,
  type FileVersion,
  type RunWorktree,
} from "./worktree-git.js";

/** Why Parallel Paths can't be merged here, when `canMerge` says so. */
export const GIT_TOO_OLD = "Parallel Paths that change files need git 2.38 or newer";

export interface Commit {
  commit: string;
  /** Empty for the first commit. */
  parents: string[];
  /** The committer date, ISO 8601. */
  date: string;
  /** The subject line of the commit message. */
  message: string;
}

/** One file of a commit, and its path relative to the Workspace. */
export interface TreeFile extends FileVersion {
  path: string;
}

/**
 * Workspace git: what a commit of the Workspace holds, and a worktree and a `telemachus/run-<id>` branch per Run, its
 * diff, and its discard. It never merges or pushes a branch of the user's: no function here touches a remote or any
 * branch but a Run's own. What a Run's Parallel Paths need, their merge included, is in worktree-git.ts. Sharing
 * `telemachus/benchmarks` is the one other merge Telemachus makes, and it lives in benchmark-sharing.ts.
 */
export class WorkspaceGit extends WorktreeGit {
  /**
   * The commit status of a file in the Workspace: the last commit that touched it, or a Draft when the file
   * has uncommitted changes or was never committed. Used for the Workflow file (its Workflow Version) and for
   * a Step's declared skills, since a Run reads both from the working copy.
   */
  async fileVersion(file: string): Promise<{ draft: true } | { draft: false; version: string }> {
    const dirty = (await this.git(this.workspaceDir, "status", "--porcelain", "--", file)).trim() !== "";
    if (dirty) return { draft: true };
    const version = (await this.git(this.workspaceDir, "log", "-1", "--format=%H", "--", file)).trim();
    return version === "" ? { draft: true } : { draft: false, version };
  }

  /**
   * The text of a file of the Workspace at a commit, or undefined if the commit has no such file. The Workspace may be
   * a folder of the repository, so the path is given to git as relative to it, not to the repository's root.
   */
  async fileAt(commit: string, file: string): Promise<string | undefined> {
    try {
      return await this.git(this.workspaceDir, "show", `${commit}:./${file}`);
    } catch {
      return undefined;
    }
  }

  /** The commits that touched any of `paths`, no commit before its children; at most `limit`, when given. */
  async commitsTouching(paths: readonly string[], limit?: number): Promise<Commit[]> {
    const out = await this.git(
      this.workspaceDir,
      "log",
      "--topo-order",
      ...(limit === undefined ? [] : [`--max-count=${limit}`]),
      "-z",
      "--format=%H%x00%P%x00%cI%x00%s",
      "--",
      ...paths,
    );
    const fields = out.split("\0");
    const commits: Commit[] = [];
    for (let i = 0; i + 3 < fields.length; i += 4) {
      const [commit, parents, date, message] = fields.slice(i, i + 4) as [string, string, string, string];
      commits.push({ commit, parents: parents.split(" ").filter(Boolean), date, message });
    }
    return commits;
  }

  /** The files of the Workspace at a commit: all of them, or those at or under `paths`. */
  async filesAt(commit: string, paths: readonly string[] = ["."]): Promise<TreeFile[]> {
    const out = await this.git(this.workspaceDir, "ls-tree", "-r", "-z", commit, "--", ...paths);
    return out
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const [mode, , id] = entry.slice(0, entry.indexOf("\t")).split(" ") as [string, string, string];
        return { mode, id, path: entry.slice(entry.indexOf("\t") + 1) };
      });
  }

  /** All the files of the Workspace at a commit, each with its size in bytes; a submodule's is 0. */
  async sizedFilesAt(commit: string): Promise<(TreeFile & { size: number })[]> {
    const out = await this.git(this.workspaceDir, "ls-tree", "-r", "-l", "-z", commit);
    return out
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const tab = entry.indexOf("\t");
        const [mode, , id, size] = entry.slice(0, tab).split(/ +/) as [string, string, string, string];
        return { mode, id, size: Number(size) || 0, path: entry.slice(tab + 1) };
      });
  }

  /** The files at or under `path` that differ from HEAD: changed, staged, deleted or untracked. */
  async uncommitted(path: string): Promise<string[]> {
    const changed = await this.git(this.workspaceDir, "diff", "--name-only", "-z", "--relative", "HEAD", "--", path);
    const untracked = await this.git(this.workspaceDir, "ls-files", "-z", "--others", "--exclude-standard", "--", path);
    return [...new Set(`${changed}${untracked}`.split("\0").filter(Boolean))].sort();
  }

  /** The files at or under `path` that git ignores, so that committing the folder leaves them out. */
  async ignored(path: string): Promise<string[]> {
    const out = await this.git(
      this.workspaceDir,
      "ls-files",
      "-z",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--",
      path,
    );
    return out.split("\0").filter(Boolean);
  }

  /**
   * Writes these files into git as a tree of their own, with git's plumbing and an index of its own: the working
   * copy, index and HEAD are not touched. A ref is made to name the tree, so that it is kept. Returns the tree's id.
   */
  async keepTree(files: readonly { path: string; mode: string; content: Buffer }[], ref: string): Promise<string> {
    return this.withIndex(async (env) => {
      const lines: string[] = [];
      for (const { path, mode, content } of files) lines.push(`${mode} ${await this.keepBlob(content)}\t${path}\n`);
      await this.gitInput(
        this.workspaceDir,
        ["update-index", "--add", "--index-info"],
        Buffer.from(lines.join("")),
        env,
      );
      const tree = (await this.gitInput(this.workspaceDir, ["write-tree"], Buffer.alloc(0), env)).trim();
      await this.git(this.workspaceDir, "update-ref", ref, tree);
      return tree;
    });
  }

  /** Makes the ref name the commit, so that the commit is kept. */
  async keepRef(ref: string, commit: string): Promise<void> {
    await this.git(this.workspaceDir, "update-ref", ref, commit);
  }

  /** The text of the content with this id. */
  async blob(id: string): Promise<string> {
    return this.git(this.workspaceDir, "cat-file", "blob", id);
  }

  async createWorktree(runId: string): Promise<RunWorktree> {
    const branch = runBranch(runId);
    const worktree = runWorktree(runId);
    await mkdir(join(this.workspaceDir, WORKTREES_DIR), { recursive: true });
    await writeFile(join(this.workspaceDir, WORKTREES_DIR, ".gitignore"), "*\n");
    const baseCommit = (await this.git(this.workspaceDir, "rev-parse", "HEAD")).trim();
    await this.git(this.workspaceDir, "worktree", "add", "-q", "-b", branch, this.absolute(worktree), baseCommit);
    return { branch, worktree, baseCommit };
  }

  /** Whether this git can merge two commits without a worktree, which `merge` needs. */
  async canMerge(): Promise<boolean> {
    const [, major, minor] = /(\d+)\.(\d+)/.exec(await this.git(this.workspaceDir, "version")) ?? [];
    return Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 38);
  }

  async diff(wt: RunWorktree): Promise<string> {
    return this.git(this.workspaceDir, "diff", wt.baseCommit, wt.branch);
  }

  /** Removes a Run's worktree, keeping its branch. Git refuses a worktree with changes that are not committed. */
  async removeWorktree(wt: RunWorktree): Promise<void> {
    await this.git(this.workspaceDir, "worktree", "remove", this.absolute(wt.worktree));
  }

  async discard(wt: RunWorktree): Promise<void> {
    await this.git(this.workspaceDir, "worktree", "remove", "--force", this.absolute(wt.worktree));
    await this.git(this.workspaceDir, "branch", "-D", wt.branch);
  }
}
