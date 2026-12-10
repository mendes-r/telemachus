import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const WORKTREES_DIR = ".telemachus/worktrees";

export interface RunWorktree {
  branch: string;
  /** Worktree path relative to the Workspace root, POSIX separators. */
  worktree: string;
  /** The Workspace commit the Run started from. */
  baseCommit: string;
}

const git = async (cwd: string, ...args: string[]) =>
  (
    await run("git", ["-c", "user.name=Telemachus", "-c", "user.email=telemachus@localhost", ...args], {
      cwd,
      maxBuffer: 64 * 1024 * 1024,
    })
  ).stdout;

/**
 * Workspace git: a worktree and a `telemachus/run-<id>` branch per Run, diffs, and discards.
 * It never merges and never pushes: no function here touches a remote or any branch but a Run's own.
 */
export class WorkspaceGit {
  constructor(private readonly workspaceDir: string) {}

  absolute(worktree: string): string {
    return join(this.workspaceDir, worktree);
  }

  /**
   * The commit status of a file in the Workspace: the last commit that touched it, or a Draft when the file
   * has uncommitted changes or was never committed. Used for the Workflow file (its Workflow Version) and for
   * a Step's declared skills, since a Run reads both from the working copy.
   */
  async fileVersion(file: string): Promise<{ draft: true } | { draft: false; version: string }> {
    const dirty = (await git(this.workspaceDir, "status", "--porcelain", "--", file)).trim() !== "";
    if (dirty) return { draft: true };
    const version = (await git(this.workspaceDir, "log", "-1", "--format=%H", "--", file)).trim();
    return version === "" ? { draft: true } : { draft: false, version };
  }

  /**
   * The text of a file of the Workspace at a commit, or undefined if the commit has no such file. The Workspace may be
   * a folder of the repository, so the path is given to git as relative to it, not to the repository's root.
   */
  async fileAt(commit: string, file: string): Promise<string | undefined> {
    try {
      return await git(this.workspaceDir, "show", `${commit}:./${file}`);
    } catch {
      return undefined;
    }
  }

  async createWorktree(runId: string): Promise<RunWorktree> {
    const branch = `telemachus/run-${runId}`;
    const worktree = `${WORKTREES_DIR}/run-${runId}`;
    await mkdir(join(this.workspaceDir, WORKTREES_DIR), { recursive: true });
    await writeFile(join(this.workspaceDir, WORKTREES_DIR, ".gitignore"), "*\n");
    const baseCommit = (await git(this.workspaceDir, "rev-parse", "HEAD")).trim();
    await git(this.workspaceDir, "worktree", "add", "-q", "-b", branch, this.absolute(worktree), baseCommit);
    return { branch, worktree, baseCommit };
  }

  /** Records whatever the Run changed as one commit on its own branch, so the branch carries the Run's work. */
  async commitChanges(wt: RunWorktree, message: string): Promise<void> {
    const cwd = this.absolute(wt.worktree);
    await git(cwd, "add", "-A");
    if ((await git(cwd, "status", "--porcelain")).trim() === "") return;
    await git(cwd, "commit", "-q", "-m", message);
  }

  async diff(wt: RunWorktree): Promise<string> {
    return git(this.workspaceDir, "diff", wt.baseCommit, wt.branch);
  }

  /** Removes a Run's worktree, keeping its branch. Git refuses a worktree with changes that are not committed. */
  async removeWorktree(wt: RunWorktree): Promise<void> {
    await git(this.workspaceDir, "worktree", "remove", this.absolute(wt.worktree));
  }

  async discard(wt: RunWorktree): Promise<void> {
    await git(this.workspaceDir, "worktree", "remove", "--force", this.absolute(wt.worktree));
    await git(this.workspaceDir, "branch", "-D", wt.branch);
  }
}
