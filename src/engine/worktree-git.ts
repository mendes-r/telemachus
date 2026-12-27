/**
 * git in the worktrees of a Run and its Parallel Paths (ADR 0025): what commits their work, and what makes, merges and
 * removes the paths' own. An ordinary Run's are worktrees of the Workspace (workspace-git.ts), a Trial's are clones of its
 * Trial repository (trial-paths.ts).
 */
import { execFile } from "node:child_process";
import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { makeWritable } from "./confinement.js";
import { copyFiles, fingerprints, placeNested } from "./shipped/copy-files.js";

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
const pathBranch = (runId: string, n: number) => `${runBranch(runId)}-path-${n}`;
const pathWorktree = (runId: string, n: number) => `${runWorktree(runId)}-path-${n}`;

/** A file in a commit's tree: its git mode, and the id of its content. For a nested repository, the commit it is at. */
export interface FileVersion {
  mode: string;
  id: string;
}

/** The mode of a nested repository: a submodule, or one a Step made. */
const NESTED = "160000";
export const isNested = (file: FileVersion | undefined): boolean => file?.mode === NESTED;

/** A file two commits changed in ways git can't put together: its versions, as an index entry of each stage has them. */
export interface UnmergedFile {
  path: string;
  /** Absent when that side has no such file. */
  ours?: FileVersion;
  theirs?: FileVersion;
}

interface Merge {
  tree: string;
  unmerged: UnmergedFile[];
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

/** Where a nested repository goes, relative to a worktree, and where it comes from. */
export interface NestedPlace {
  path?: string;
  as: string;
}

/**
 * All that is asked of git for a Run's work and its Parallel Paths. It touches no branch but a Run's own, and all it
 * merges is a Run's `telemachus/run-<id>-path-<n>` branches into that Run's branch.
 */
export class WorktreeGit {
  constructor(protected readonly workspaceDir: string) {}

  /** Everything this class asks of git goes through here: a Trial's git runs elsewhere (trial-paths.ts). */
  protected run(cwd: string, args: string[], options: GitOptions = {}): Promise<Buffer> {
    return runGit(cwd, args, cwd === this.workspaceDir ? options : { ...options, env: withinIt(cwd, options.env) });
  }

  protected async git(cwd: string, ...args: string[]): Promise<string> {
    return (await this.run(cwd, args)).toString("utf8");
  }

  protected async gitInput(cwd: string, args: string[], input: Buffer, env?: GitOptions["env"]): Promise<string> {
    return (await this.run(cwd, [...OURS_ALONE, ...args], { input, ...(env ? { env } : {}) })).toString("utf8");
  }

  absolute(worktree: string): string {
    return join(this.workspaceDir, worktree);
  }

  /** The full id of the commit `ref` names, or undefined if it names none. It is looked for from the folder `at`. */
  resolveCommit(ref: string, at?: string): Promise<string | undefined> {
    return this.resolveObject(`${ref}^{commit}`, at);
  }

  /** The full id of the object (a commit or a tree) a ref names, or undefined if it names none. */
  async resolveObject(ref: string, at = this.workspaceDir): Promise<string | undefined> {
    try {
      return (await this.git(at, "rev-parse", "--verify", "--quiet", "--end-of-options", ref)).trim();
    } catch {
      return undefined;
    }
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

  /** The content with this id, byte for byte. */
  blobBytes(id: string): Promise<Buffer> {
    return this.bytes("cat-file", "blob", id);
  }

  /** What git prints, as it prints it. A file is copied whole, however large. */
  bytes(...args: string[]): Promise<Buffer> {
    return this.run(this.workspaceDir, args, { maxBuffer: Infinity });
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

  /** What a tree or commit has at this path: a file, a nested repository, or a folder, whose mode is 040000. */
  async versionIn(wt: RunWorktree, tree: string, path: string): Promise<FileVersion | undefined> {
    const out = await this.git(this.absolute(wt.worktree), "--literal-pathspecs", "ls-tree", "-z", tree, "--", path);
    const [mode, , id] = out.slice(0, out.indexOf("\t")).split(" ");
    return id ? { mode: mode!, id } : undefined;
  }

  /** Keeps this content in git, and returns its id. */
  async keepBlob(content: Buffer): Promise<string> {
    return (await this.gitInput(this.workspaceDir, ["hash-object", "-w", "--stdin"], content)).trim();
  }

  /** The tree with these files changed; one without a `file` is taken out. */
  async changedTree(tree: string, changes: readonly { path: string; file?: FileVersion }[]): Promise<string> {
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
   * The nested repositories of a worktree, relative to it: submodules, and those Steps made. git keeps which commit each is
   * at, and none of its files.
   */
  async nestedIn(wt: RunWorktree): Promise<string[]> {
    return Object.values(await this.nestedByIndex(wt)).flat();
  }

  private async nestedByIndex(wt: RunWorktree): Promise<{ staged: string[]; others: string[] }> {
    const list = async (...args: string[]) =>
      (await this.run(this.absolute(wt.worktree), ["ls-files", "-z", ...args], { maxBuffer: Infinity }))
        .toString("utf8")
        .split("\0");
    return {
      staged: (await list("--stage"))
        .filter((entry) => entry.startsWith(`${NESTED} `))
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

  /** By nested repository, what tells whether anything in it was changed; empty when there is nothing (copy-files.js). */
  nestedStates(wt: RunWorktree, paths: readonly string[]): Promise<Record<string, string>> {
    return fingerprints({ root: this.absolute(wt.worktree), paths });
  }

  /** Puts nested repositories of one worktree in place of what another has at `as`; without a `path`, removes that. */
  async placeNested(from: RunWorktree, to: RunWorktree, folders: readonly NestedPlace[]): Promise<void> {
    await placeNested({ from: this.absolute(from.worktree), to: this.absolute(to.worktree), folders });
  }

  /** The commit without these paths, for a merge that must not see them. */
  async commitWithout(commit: string, paths: readonly string[]): Promise<string> {
    if (paths.length === 0) return commit;
    const tree = await this.changedTree(
      commit,
      paths.map((path) => ({ path })),
    );
    return this.commitTree(tree, [commit], "Without nested repositories");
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
}
