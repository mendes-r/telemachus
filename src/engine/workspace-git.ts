import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { makeWritable } from "./confinement.js";

const run = promisify(execFile);

/**
 * What the user's git configuration must not do to a commit, a merge or a worktree Telemachus makes for a Run: run a
 * hook, ask for a signature, or refuse a commit without one.
 */
const OURS_ALONE = ["core.hooksPath=/dev/null", "commit.gpgSign=false", "merge.verifySignatures=false"].flatMap((c) => [
  "-c",
  c,
]);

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

/** The branch and worktree of the Run's `n`th Parallel Path. Git can't hold `run-<id>/...` beside `run-<id>`. */
export const pathBranch = (runId: string, n: number) => `${runBranch(runId)}-path-${n}`;
export const pathWorktree = (runId: string, n: number) => `${runWorktree(runId)}-path-${n}`;

/** A file two commits changed in ways git can't put together: its versions, as an index entry of each stage has them. */
export interface UnmergedFile {
  path: string;
  /** Absent when that side has no such file. */
  ours?: { mode: string; id: string };
  theirs?: { mode: string; id: string };
}

export interface Merge {
  tree: string;
  unmerged: UnmergedFile[];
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

/** Whether something is at the path; a link counts, wherever it leads. */
const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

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
 * Workspace git: a worktree and a `telemachus/run-<id>` branch per Run, and one per Parallel Path of it, diffs, and
 * discards. It never merges or pushes a branch of the user's: no function here touches a remote or any branch but a
 * Run's own. All it merges is a Run's `telemachus/run-<id>-path-<n>` branches into that Run's branch (ADR 0025). Sharing
 * `telemachus/benchmarks` is the one other merge Telemachus makes, and it lives in benchmark-sharing.ts.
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

  /**
   * Records what the worktree holds as one commit on its own branch, so the branch carries the work, and returns the last
   * commit of that branch. A Step may have switched to another branch, or left a merge half done: what is in the files
   * counts, and no branch but the worktree's own is written. `backOnBranch` then puts the worktree on it again.
   */
  async commitWork(wt: RunWorktree, message: string, { backOnBranch = false } = {}): Promise<string> {
    const cwd = this.absolute(wt.worktree);
    const own = (...args: string[]) => git(cwd, ...OURS_ALONE, ...args);
    const ref = `refs/heads/${wt.branch}`;
    await own("add", "-A");
    const tree = (await own("write-tree")).trim();
    const last = await this.resolveCommit(ref);
    // A Step may also have moved the branch to before its start: what it undid there would not count as a change.
    const grown = last !== undefined && (await this.holds(last, wt.baseCommit));
    let commit = last;
    if (!grown || !(await this.sameFiles(last, tree))) {
      commit = (await own("commit-tree", tree, "-p", grown ? last : wt.baseCommit, "-m", message)).trim();
      await own("update-ref", ref, commit);
    }
    const head = (await own("symbolic-ref", "-q", "HEAD").catch(() => "")).trim();
    if (backOnBranch) await own("symbolic-ref", "HEAD", ref);
    // The files are the commit's already: this only tells the index so, and ends a merge left half done.
    if (backOnBranch || (head === ref && commit !== last)) await own("reset", "-q");
    return commit!;
  }

  /** Whether the commit `earlier` is `commit` or in its history. */
  async holds(commit: string, earlier: string): Promise<boolean> {
    try {
      await git(this.workspaceDir, "merge-base", "--is-ancestor", earlier, commit);
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code === 1) return false;
      throw e;
    }
  }

  /** Whether two commits hold the same files. */
  async sameFiles(a: string, b: string): Promise<boolean> {
    return (await this.resolveObject(`${a}^{tree}`)) === (await this.resolveObject(`${b}^{tree}`));
  }

  /** A place for the worktree of a Run's Parallel Path: the `n`th, or the first of `others` when something is there. */
  async freePathPlace(runId: string, n: number, others: number): Promise<Pick<RunWorktree, "branch" | "worktree">> {
    for (let at = n; ; at = at < others ? others : at + 1) {
      const place = { branch: pathBranch(runId, at), worktree: pathWorktree(runId, at) };
      if (!(await this.pathExists(place))) return place;
    }
  }

  /** Whether there is anything of a Parallel Path: its branch or its worktree. */
  async pathExists({ branch, worktree }: Pick<RunWorktree, "branch" | "worktree">): Promise<boolean> {
    if (await isThere(this.absolute(worktree))) return true;
    return (await this.resolveCommit(`refs/heads/${branch}`)) !== undefined;
  }

  /** Makes the worktree and branch of a Parallel Path, at the commit it starts from. */
  async addPathWorktree(wt: RunWorktree): Promise<void> {
    // Forced, as git may remember a worktree at this place that is there no more.
    const add = ["worktree", "add", "-q", "--force", "-b", wt.branch, this.absolute(wt.worktree), wt.baseCommit];
    await git(this.workspaceDir, ...OURS_ALONE, ...add);
  }

  /** The files and whole folders of a worktree that git ignores, relative to it. */
  async ignoredIn(wt: RunWorktree): Promise<string[]> {
    const args = ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"];
    const found = (await git(this.absolute(wt.worktree), ...args)).split("\0").filter(Boolean).sort();
    // A folder that holds only ignored files is listed, and so are they.
    const folders: string[] = [];
    return found.filter((path) => {
      if (folders.some((folder) => path.startsWith(folder))) return false;
      if (path.endsWith("/")) folders.push(path);
      return true;
    });
  }

  /** Whether this git can merge two commits without a worktree, which `merge` needs. */
  async canMerge(): Promise<boolean> {
    const [, major, minor] = /(\d+)\.(\d+)/.exec(await git(this.workspaceDir, "version")) ?? [];
    return Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 38);
  }

  /**
   * Merges two commits into a tree, in git's object store alone: no branch, index or file changes. In a file it could
   * not merge, git marks the versions with the ids of the two commits as given.
   */
  async merge(wt: RunWorktree, ours: string, theirs: string): Promise<Merge> {
    const args = [
      ...["-c", "merge.conflictStyle=merge"],
      // A file added to a folder the other side renamed stays where it was added, instead of being a conflict.
      ...["-c", "merge.directoryRenames=false"],
      ...["merge-tree", "--write-tree", "-z", "--no-messages", ours, theirs],
    ];
    const out = await git(this.absolute(wt.worktree), ...args).catch((e: { code?: unknown; stdout?: string }) => {
      // It exits with 1 when there are conflicts, and has then still written the tree.
      if (e.code === 1 && e.stdout) return e.stdout;
      throw e;
    });
    const [tree, ...entries] = out.split("\0").filter(Boolean) as [string, ...string[]];
    const unmerged = new Map<string, UnmergedFile>();
    for (const entry of entries) {
      const tab = entry.indexOf("\t");
      const path = entry.slice(tab + 1);
      const [mode, id, stage] = entry.slice(0, tab).split(" ") as [string, string, string];
      const file = unmerged.get(path) ?? { path };
      unmerged.set(path, file);
      if (stage === "2") file.ours = { mode, id };
      if (stage === "3") file.theirs = { mode, id };
    }
    return { tree: tree.trim(), unmerged: [...unmerged.values()] };
  }

  /** The file of a tree at this path, if it has one. */
  async fileIn(wt: RunWorktree, tree: string, path: string): Promise<{ mode: string; id: string } | undefined> {
    const out = await git(this.absolute(wt.worktree), "--literal-pathspecs", "ls-tree", "-z", tree, "--", path);
    const [mode, type, id] = out.slice(0, out.indexOf("\t")).split(" ");
    return type === "blob" ? { mode: mode!, id: id! } : undefined;
  }

  /** Keeps this content in git, and returns its id. */
  async keepBlob(content: Buffer): Promise<string> {
    return (await gitInput(this.workspaceDir, ["hash-object", "-w", "--stdin"], content)).trim();
  }

  /** The tree with these files changed; one without a `file` is taken out. */
  async changedTree(
    tree: string,
    changes: readonly { path: string; file?: { mode: string; id: string } }[],
  ): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "telemachus-tree-"));
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
    const lines = changes.map(({ path, file }) =>
      file ? `${file.mode} ${file.id}\t${path}\0` : `0 ${"0".repeat(tree.length)}\t${path}\0`,
    );
    try {
      await gitInput(this.workspaceDir, ["read-tree", tree], Buffer.alloc(0), env);
      await gitInput(this.workspaceDir, ["update-index", "-z", "--index-info"], Buffer.from(lines.join("")), env);
      return (await gitInput(this.workspaceDir, ["write-tree"], Buffer.alloc(0), env)).trim();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** A commit of this tree. No branch names it yet. */
  async commitTree(tree: string, parents: string[], message: string): Promise<string> {
    const args = ["commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-m", message];
    return (await git(this.workspaceDir, ...OURS_ALONE, ...args)).trim();
  }

  /** Moves a Run's branch and worktree on to a commit that has the branch's last one in its history. */
  async moveOn(wt: RunWorktree, commit: string): Promise<void> {
    await git(this.absolute(wt.worktree), ...OURS_ALONE, "merge", "-q", "--ff-only", commit);
  }

  /**
   * Moves the git repositories that Steps made inside a path's worktree into the Run's. Git keeps only which commit such
   * a repository is at, so merging brings an empty folder.
   */
  async moveNestedRepositories(from: RunWorktree, to: RunWorktree): Promise<void> {
    const entries = (await git(this.absolute(from.worktree), "ls-files", "-s", "-z")).split("\0");
    for (const entry of entries.filter((e) => e.startsWith("160000 "))) {
      const path = entry.slice(entry.indexOf("\t") + 1);
      const [source, target] = [from, to].map((wt) => join(this.absolute(wt.worktree), path)) as [string, string];
      const isRepository = (await lstat(join(source, ".git")).catch(() => undefined))?.isDirectory();
      const empty = (await readdir(target).catch(() => undefined))?.length === 0;
      if (!isRepository || !empty) continue;
      await rmdir(target);
      await rename(source, target);
    }
  }

  /** Removes the worktree and branch of a Parallel Path, whatever is left of them. */
  async removePath(wt: RunWorktree): Promise<void> {
    const folder = this.absolute(wt.worktree);
    // Twice, for a worktree a Step locked. It fails for one git doesn't know, and for read-only folders in it.
    await git(this.workspaceDir, ...OURS_ALONE, "worktree", "remove", "--force", "--force", folder).catch(async () => {
      if (!(await isThere(folder))) return;
      await makeWritable(folder);
      await git(this.workspaceDir, ...OURS_ALONE, "worktree", "remove", "--force", "--force", folder).catch(() => {});
      await rm(folder, { recursive: true, force: true });
    });
    if ((await this.resolveCommit(`refs/heads/${wt.branch}`)) !== undefined)
      await git(this.workspaceDir, ...OURS_ALONE, "branch", "-q", "-D", wt.branch);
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
