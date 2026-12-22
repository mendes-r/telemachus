import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const WORKTREES_DIR = ".telemachus/worktrees";
/** The branch of the Run with this id, and where its worktree lies, relative to the Workspace root. */
export const runBranch = (runId: string) => `telemachus/run-${runId}`;
export const runWorktree = (runId: string) => `${WORKTREES_DIR}/run-${runId}`;

export interface RunWorktree {
  branch: string;
  /** Worktree path relative to the Workspace root, POSIX separators. */
  worktree: string;
  /** The Workspace commit the Run started from. */
  baseCommit: string;
}

export interface Commit {
  commit: string;
  /** Empty for the first commit. */
  parents: string[];
  /** The committer date, ISO 8601. */
  date: string;
  /** The subject line of the commit message. */
  message: string;
}

/** Runs git in `cwd` as Telemachus, and returns what it printed. */
export const git = async (cwd: string, ...args: string[]) =>
  (
    await run("git", ["-c", "user.name=Telemachus", "-c", "user.email=telemachus@localhost", ...args], {
      cwd,
      maxBuffer: 64 * 1024 * 1024,
    })
  ).stdout;

/** Runs git in `cwd` with `input` on its standard input, and returns what it printed. */
const gitInput = (cwd: string, args: string[], input: Buffer, env?: NodeJS.ProcessEnv) =>
  new Promise<string>((resolve, reject) => {
    const child = execFile(
      "git",
      ["-c", "user.name=Telemachus", "-c", "user.email=telemachus@localhost", ...args],
      { cwd, maxBuffer: 64 * 1024 * 1024, ...(env ? { env } : {}) },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    // A command that reads no input may be gone before it is written; its exit says what went wrong.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });

/** One file of a commit: its git mode, the id of its content, and its path relative to the Workspace. */
export interface TreeFile {
  mode: string;
  id: string;
  path: string;
}

/**
 * Workspace git: a worktree and a `telemachus/run-<id>` branch per Run, diffs, and discards.
 * It never merges and never pushes: no function here touches a remote or any branch but a Run's own. Sharing
 * `telemachus/benchmarks` is the one exception Telemachus makes, and it lives in benchmark-sharing.ts.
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

  /** The commits that touched any of `paths`, no commit before its children; at most `limit`, when given. */
  async commitsTouching(paths: readonly string[], limit?: number): Promise<Commit[]> {
    const out = await git(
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

  /** The full id of the commit `ref` names, or undefined if it names none. */
  async resolveCommit(ref: string): Promise<string | undefined> {
    try {
      return (
        await git(this.workspaceDir, "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`)
      ).trim();
    } catch {
      return undefined;
    }
  }

  /** The files of the Workspace at a commit: all of them, or those at or under `paths`. */
  async filesAt(commit: string, paths: readonly string[] = ["."]): Promise<TreeFile[]> {
    const out = await git(this.workspaceDir, "ls-tree", "-r", "-z", commit, "--", ...paths);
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
    const out = await git(this.workspaceDir, "ls-tree", "-r", "-l", "-z", commit);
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
    const changed = await git(this.workspaceDir, "diff", "--name-only", "-z", "--relative", "HEAD", "--", path);
    const untracked = await git(this.workspaceDir, "ls-files", "-z", "--others", "--exclude-standard", "--", path);
    return [...new Set(`${changed}${untracked}`.split("\0").filter(Boolean))].sort();
  }

  /** The files at or under `path` that git ignores, so that committing the folder leaves them out. */
  async ignored(path: string): Promise<string[]> {
    const out = await git(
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

  /** The full id of the object (a commit or a tree) a ref names, or undefined if it names none. */
  async resolveObject(ref: string): Promise<string | undefined> {
    try {
      return (await git(this.workspaceDir, "rev-parse", "--verify", "--quiet", "--end-of-options", ref)).trim();
    } catch {
      return undefined;
    }
  }

  /**
   * Writes these files into git as a tree of their own, with git's plumbing and an index of its own: the working
   * copy, index and HEAD are not touched. A ref is made to name the tree, so that it is kept. Returns the tree's id.
   */
  async keepTree(files: readonly { path: string; mode: string; content: Buffer }[], ref: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "telemachus-tree-"));
    try {
      const lines: string[] = [];
      for (const { path, mode, content } of files) {
        const id = (await gitInput(this.workspaceDir, ["hash-object", "-w", "--stdin"], content)).trim();
        lines.push(`${mode} ${id}\t${path}\n`);
      }
      const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
      await gitInput(this.workspaceDir, ["update-index", "--add", "--index-info"], Buffer.from(lines.join("")), env);
      const tree = (await gitInput(this.workspaceDir, ["write-tree"], Buffer.alloc(0), env)).trim();
      await git(this.workspaceDir, "update-ref", ref, tree);
      return tree;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Makes the ref name the commit, so that the commit is kept. */
  async keepRef(ref: string, commit: string): Promise<void> {
    await git(this.workspaceDir, "update-ref", ref, commit);
  }

  /** The content with this id, byte for byte. */
  blobBytes(id: string): Promise<Buffer> {
    return this.bytes("cat-file", "blob", id);
  }

  /** What git prints, as it prints it. */
  async bytes(...args: string[]): Promise<Buffer> {
    const { stdout } = await run("git", args, {
      cwd: this.workspaceDir,
      encoding: "buffer",
      // A file is copied whole, however large.
      maxBuffer: Infinity,
    });
    return stdout;
  }

  /** The text of the content with this id. */
  async blob(id: string): Promise<string> {
    return git(this.workspaceDir, "cat-file", "blob", id);
  }

  async createWorktree(runId: string): Promise<RunWorktree> {
    const branch = runBranch(runId);
    const worktree = runWorktree(runId);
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
