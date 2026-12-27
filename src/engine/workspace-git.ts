import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { makeWritable } from "./confinement.js";
import { copyFiles } from "./shipped/copy-files.js";

/**
 * What the user's git configuration must not do to a commit, a merge or a worktree Telemachus makes for a Run: run a
 * hook, ask for a signature, refuse a commit without one, or go on into the repositories nested in it.
 */
export const OURS_ALONE = [
  "core.hooksPath=/dev/null",
  "commit.gpgSign=false",
  "merge.verifySignatures=false",
  "submodule.recurse=false",
].flatMap((c) => ["-c", c]);

/** Who a commit is by. */
export const AS_TELEMACHUS = ["-c", "user.name=Telemachus", "-c", "user.email=telemachus@localhost"];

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

/** Why Parallel Paths can't be merged here, when `canMerge` says so. */
export const GIT_TOO_OLD = "Parallel Paths that change files need git 2.38 or newer";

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

export interface GitOptions {
  /** Its standard input. */
  input?: Buffer;
  /** Added to its environment. */
  env?: Record<string, string>;
  /** The most it may print, in bytes. */
  maxBuffer?: number;
}

const MAX_PRINTED = 64 * 1024 * 1024;

/** Runs git in `cwd` as Telemachus. When it fails, the error has its exit `code` and, as `stdout`, what it printed. */
const runGit = (cwd: string, args: string[], { input, env, maxBuffer = MAX_PRINTED }: GitOptions = {}) =>
  new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      "git",
      [...AS_TELEMACHUS, ...args],
      { cwd, maxBuffer, encoding: "buffer", ...(env ? { env: { ...process.env, ...env } } : {}) },
      (error, stdout) => (error ? reject(Object.assign(error, { stdout: stdout.toString("utf8") })) : resolve(stdout)),
    );
    if (input === undefined) return;
    // A command that reads no input may be gone before it is written; its exit says what went wrong.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });

/**
 * Keeps git to the worktree or repository at `dir`. Without its `.git`, which a Step can remove, git would go on to the
 * folders above, find the Workspace's own, and change the branch the user is on.
 */
export const withinIt = (dir: string, env: GitOptions["env"] = {}) => ({
  ...env,
  GIT_CEILING_DIRECTORIES: dirname(dir),
});

/** Runs git in `cwd` as Telemachus, and returns what it printed. */
export const git = async (cwd: string, ...args: string[]) => (await runGit(cwd, args)).toString("utf8");

/** Whether something is at the path; a link counts, wherever it leads. */
const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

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
  constructor(protected readonly workspaceDir: string) {}

  /** Everything this class asks of git goes through here: a Trial's git runs elsewhere (trial-paths.ts). */
  protected run(cwd: string, args: string[], options: GitOptions = {}): Promise<Buffer> {
    return runGit(cwd, args, cwd === this.workspaceDir ? options : { ...options, env: withinIt(cwd, options.env) });
  }

  protected async git(cwd: string, ...args: string[]): Promise<string> {
    return (await this.run(cwd, args)).toString("utf8");
  }

  private async gitInput(cwd: string, args: string[], input: Buffer, env?: GitOptions["env"]): Promise<string> {
    return (await this.run(cwd, [...OURS_ALONE, ...args], { input, ...(env ? { env } : {}) })).toString("utf8");
  }

  absolute(worktree: string): string {
    return join(this.workspaceDir, worktree);
  }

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

  /** The full id of the commit `ref` names, or undefined if it names none. It is looked for from the folder `at`. */
  resolveCommit(ref: string, at?: string): Promise<string | undefined> {
    return this.resolveObject(`${ref}^{commit}`, at);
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

  /** The full id of the object (a commit or a tree) a ref names, or undefined if it names none. */
  async resolveObject(ref: string, at = this.workspaceDir): Promise<string | undefined> {
    try {
      return (await this.git(at, "rev-parse", "--verify", "--quiet", "--end-of-options", ref)).trim();
    } catch {
      return undefined;
    }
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

  /** Gives `work` what makes git use an index of its own, which is gone afterwards. */
  protected async withIndex<T>(work: (env: Record<string, string>) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "telemachus-tree-"));
    try {
      return await work({ GIT_INDEX_FILE: join(dir, "index") });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Makes the ref name the commit, so that the commit is kept. */
  async keepRef(ref: string, commit: string): Promise<void> {
    await this.git(this.workspaceDir, "update-ref", ref, commit);
  }

  /** The content with this id, byte for byte. */
  blobBytes(id: string): Promise<Buffer> {
    return this.bytes("cat-file", "blob", id);
  }

  /** What git prints, as it prints it. A file is copied whole, however large. */
  bytes(...args: string[]): Promise<Buffer> {
    return this.run(this.workspaceDir, args, { maxBuffer: Infinity });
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

  /**
   * Records what the worktree holds as one commit on its own branch, so the branch carries the work, and returns the last
   * commit of that branch. A Step may have switched to another branch, or left a merge half done: what is in the files
   * counts, and no branch but the worktree's own is written. `backOnBranch` then puts the worktree on it again.
   */
  async commitWork(wt: RunWorktree, message: string, { backOnBranch = false } = {}): Promise<string> {
    const cwd = this.absolute(wt.worktree);
    const own = (...args: string[]) => this.git(cwd, ...OURS_ALONE, ...args);
    const ref = `refs/heads/${wt.branch}`;
    await this.stage(wt);
    const tree = (await own("write-tree")).trim();
    const last = await this.resolveCommit(ref, cwd);
    // A Step may also have moved the branch to before its start: what it undid there would not count as a change.
    const grown = last !== undefined && (await this.holds(last, wt.baseCommit, cwd));
    let commit = last;
    if (!grown || !(await this.sameFiles(last, tree, cwd))) {
      commit = (await own("commit-tree", tree, "-p", grown ? last : wt.baseCommit, "-m", message)).trim();
      await own("update-ref", ref, commit);
    }
    const head = (await own("symbolic-ref", "-q", "HEAD").catch(() => "")).trim();
    if (backOnBranch) await own("symbolic-ref", "HEAD", ref);
    // The files are the commit's already: this only tells the index so, and ends a merge left half done.
    if (backOnBranch || (head === ref && commit !== last)) await own("reset", "-q");
    return commit!;
  }

  private async nestedByIndex(wt: RunWorktree): Promise<{ staged: string[]; others: string[] }> {
    const list = async (...args: string[]) =>
      (await this.run(this.absolute(wt.worktree), ["ls-files", "-z", ...args], { maxBuffer: Infinity }))
        .toString("utf8")
        .split("\0");
    return {
      staged: (await list("--stage"))
        .filter((entry) => entry.startsWith("160000 "))
        .map((entry) => entry.slice(entry.indexOf("\t") + 1)),
      // A folder is listed itself only when it is a repository: of any other, the files are.
      others: (await list("--others", "--exclude-standard"))
        .filter((path) => path.endsWith("/"))
        .map((path) => path.slice(0, -1)),
    };
  }

  /**
   * Stages all that is in a worktree. git is kept from looking for changes inside a nested repository, as it would do
   * that with the configuration in there, which can name commands to run (`core.fsmonitor`, filters) and which nothing
   * given to the outer git overrules for certain. One without a commit is left out: git can't stage it, nor anything else
   * while it is among what is asked for.
   */
  private async stage(wt: RunWorktree): Promise<void> {
    const cwd = this.absolute(wt.worktree);
    const { staged, others } = await this.nestedByIndex(wt);
    const nested = [...staged, ...others];
    await this.git(cwd, ...OURS_ALONE, "add", "-A", "--", ".", ...nested.map((path) => `:(exclude,literal)${path}`));
    const atCommit = [...staged];
    for (const path of others) if (await this.resolveNested(cwd, path)) atCommit.push(path);
    if (atCommit.length === 0) return;
    // What was left out of the files on purpose is not taken for removed.
    const how = ["--add", "--remove", "--replace", "--ignore-skip-worktree-entries"];
    const paths = Buffer.from(atCommit.map((path) => `${path}\0`).join(""));
    await this.gitInput(cwd, ["update-index", ...how, "-z", "--stdin"], paths);
  }

  /** The commit a nested repository is at. Asking runs nothing it configures. */
  private async resolveNested(cwd: string, path: string): Promise<string | undefined> {
    return this.git(cwd, "-C", path, "rev-parse", "--verify", "--quiet", "HEAD").catch(() => undefined);
  }

  /** Whether the commit `earlier` is `commit` or in its history. */
  async holds(commit: string, earlier: string, at = this.workspaceDir): Promise<boolean> {
    try {
      await this.git(at, "merge-base", "--is-ancestor", earlier, commit);
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code === 1) return false;
      throw e;
    }
  }

  /** Whether two commits hold the same files. */
  async sameFiles(a: string, b: string, at?: string): Promise<boolean> {
    return (await this.resolveObject(`${a}^{tree}`, at)) === (await this.resolveObject(`${b}^{tree}`, at));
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
    await this.git(this.workspaceDir, ...OURS_ALONE, ...add);
  }

  /** The files and whole folders of a worktree that git ignores, relative to it. */
  async ignoredIn(wt: RunWorktree): Promise<string[]> {
    const args = ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"];
    const found = (await this.git(this.absolute(wt.worktree), ...args)).split("\0").filter(Boolean).sort();
    // A folder that holds only ignored files is listed, and so are they.
    const folders: string[] = [];
    return found.filter((path) => {
      if (folders.some((folder) => path.startsWith(folder))) return false;
      if (path.endsWith("/")) folders.push(path);
      return true;
    });
  }

  /** Copies files git ignores, given by `ignoredIn`, from a Run's worktree into a path's. */
  async copyInto(to: RunWorktree, from: RunWorktree, paths: readonly string[], signal: AbortSignal): Promise<void> {
    await copyFiles(
      { copies: [{ from: this.absolute(from.worktree), to: this.absolute(to.worktree), paths }] },
      signal,
    );
  }

  /** Whether this git can merge two commits without a worktree, which `merge` needs. */
  async canMerge(): Promise<boolean> {
    const [, major, minor] = /(\d+)\.(\d+)/.exec(await this.git(this.workspaceDir, "version")) ?? [];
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
    const out = await this.git(this.absolute(wt.worktree), ...args).catch((e: { code?: unknown; stdout?: string }) => {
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
    const out = await this.git(this.absolute(wt.worktree), "--literal-pathspecs", "ls-tree", "-z", tree, "--", path);
    const [mode, type, id] = out.slice(0, out.indexOf("\t")).split(" ");
    return type === "blob" ? { mode: mode!, id: id! } : undefined;
  }

  /** Keeps this content in git, and returns its id. */
  async keepBlob(content: Buffer): Promise<string> {
    return (await this.gitInput(this.workspaceDir, ["hash-object", "-w", "--stdin"], content)).trim();
  }

  /** The tree with these files changed; one without a `file` is taken out. */
  async changedTree(
    tree: string,
    changes: readonly { path: string; file?: { mode: string; id: string } }[],
  ): Promise<string> {
    const lines = changes.map(({ path, file }) =>
      file ? `${file.mode} ${file.id}\t${path}\0` : `0 ${"0".repeat(tree.length)}\t${path}\0`,
    );
    return this.withIndex(async (env) => {
      await this.gitInput(this.workspaceDir, ["read-tree", tree], Buffer.alloc(0), env);
      await this.gitInput(this.workspaceDir, ["update-index", "-z", "--index-info"], Buffer.from(lines.join("")), env);
      return (await this.gitInput(this.workspaceDir, ["write-tree"], Buffer.alloc(0), env)).trim();
    });
  }

  /** A commit of this tree. No branch names it yet. */
  async commitTree(tree: string, parents: string[], message: string): Promise<string> {
    const args = ["commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-m", message];
    return (await this.git(this.workspaceDir, ...OURS_ALONE, ...args)).trim();
  }

  /** Moves a Run's branch and worktree on to a commit that has the branch's last one in its history. */
  async moveOn(wt: RunWorktree, commit: string): Promise<void> {
    await this.git(this.absolute(wt.worktree), ...OURS_ALONE, "merge", "-q", "--ff-only", commit);
  }

  /**
   * Moves the git repositories that Steps made inside a path's worktree into the Run's. Git keeps only which commit such
   * a repository is at, so merging brings an empty folder.
   */
  async moveNestedRepositories(from: RunWorktree, to: RunWorktree): Promise<void> {
    for (const path of await this.linkedRepositories(from)) {
      const [source, target] = [from, to].map((wt) => join(this.absolute(wt.worktree), path)) as [string, string];
      const isRepository = (await lstat(join(source, ".git")).catch(() => undefined))?.isDirectory();
      const empty = (await readdir(target).catch(() => undefined))?.length === 0;
      if (!isRepository || !empty) continue;
      await rmdir(target);
      await rename(source, target);
    }
  }

  /** Where the index of a worktree has a repository, a submodule or one a Step made, instead of files. */
  protected async linkedRepositories(wt: RunWorktree): Promise<string[]> {
    const entries = (await this.git(this.absolute(wt.worktree), "ls-files", "-s", "-z")).split("\0");
    return entries.filter((e) => e.startsWith("160000 ")).map((e) => e.slice(e.indexOf("\t") + 1));
  }

  /** Removes the worktree and branch of a Parallel Path, whatever is left of them. */
  async removePath(wt: RunWorktree): Promise<void> {
    const folder = this.absolute(wt.worktree);
    // Twice, for a worktree a Step locked. It fails for one git doesn't know, and for read-only folders in it.
    await this.git(this.workspaceDir, ...OURS_ALONE, "worktree", "remove", "--force", "--force", folder).catch(
      async () => {
        if (!(await isThere(folder))) return;
        await makeWritable(folder);
        await this.git(this.workspaceDir, ...OURS_ALONE, "worktree", "remove", "--force", "--force", folder).catch(
          () => {},
        );
        await rm(folder, { recursive: true, force: true });
      },
    );
    if ((await this.resolveCommit(`refs/heads/${wt.branch}`)) !== undefined)
      await this.git(this.workspaceDir, ...OURS_ALONE, "branch", "-q", "-D", wt.branch);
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
