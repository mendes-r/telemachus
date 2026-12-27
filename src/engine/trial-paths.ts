/**
 * The Parallel Paths of a Trial (ADRs 0017 and 0025). Each works in a clone of the Trial repository of its own, in a
 * Trial Confinement of its own, where an ordinary Run's path has a linked worktree: that would share one git directory,
 * which each path could write to.
 *
 * What is made and merged is what an ordinary Run's is, by the same steps. But everything here is the Trial's to
 * configure (git's settings, hooks, attributes and drivers, nested repositories, links), so nothing of it is touched
 * from outside: each git command, and each copy, is a process inside the Trial Confinement of the folder it works in.
 * Telemachus reads only what they print.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Confinement } from "./confinement.js";
import { WorkflowFailure } from "./host.js";
import type { RecordWithWorktree } from "./path-worktrees.js";
import { DRAIN_MS, killGroup, kills } from "./shell-tool.js";
import { readShipped } from "./shipped.js";
import type * as shipped from "./shipped/copy-files.js";
import { removePathClones, removeTrialFolder, trialLaunch } from "./trial-repository.js";
import { AS_TELEMACHUS, OURS_ALONE, runBranch, withinIt, WorktreeGit } from "./worktree-git.js";
import type { GitOptions, NestedPlace, RunWorktree } from "./worktree-git.js";

/** The most git may print here in one command, whatever is asked of it: a Trial can make it print without end. */
const MAX_PRINTED = 256 * 1024 * 1024;

/**
 * git failed in a repository of the Trial's. It fails the Run as it would an ordinary one, by the Workflow's own doing: a
 * Step has damaged the repository, or left it in a state git refuses.
 */
class GitFailure extends WorkflowFailure {
  constructor(
    message: string,
    /** The exit code, and what it printed: what `WorktreeGit` looks at. */
    readonly code: number | null,
    readonly stdout: string,
  ) {
    super(message);
  }
}

interface TrialPaths {
  id: string;
  workspaceDir: string;
  /** The Trial repository, relative to the Workspace root. */
  repository: string;
  baseCommit: string;
  confinement?: Confinement;
  confine?(repository: string): Promise<Confinement>;
  /** Aborted when the Run is cancelled, by the time limit too: what is being made or merged ends at once. */
  signal: AbortSignal;
}

/** git for a Trial's Parallel Paths: what is asked of the Workspace's repository is asked of the Trial's. */
export class TrialPathGit extends WorktreeGit {
  /** What PathWorktrees keeps the paths in. It is never saved: `removePathClones` finds what a crash leaves. */
  readonly record: RecordWithWorktree;
  private readonly repository: string;
  /** By the folder of its clone, what a path is confined by. */
  private readonly paths = new Map<string, Confinement | undefined>();

  constructor(private readonly trial: TrialPaths) {
    super(trial.workspaceDir);
    const { id, repository, baseCommit } = trial;
    this.record = { id, branch: runBranch(id), worktree: repository, baseCommit };
    this.repository = this.absolute(repository);
  }

  /** What confines the processes of the Trial that work in this folder: its repository, or the clone of a path. */
  confinementOf(dir: string): Confinement | undefined {
    if (dir === this.repository) return this.trial.confinement;
    // Never another's, and never none by mistake.
    if (!this.paths.has(dir)) throw new Error(`Nothing of the Trial works in ${dir}`);
    return this.paths.get(dir);
  }

  /** How a process of the Trial is launched, by the folder it works in. */
  readonly launch: Confinement["wrap"] = (command, args, options) =>
    trialLaunch(this.confinementOf(options.cwd))(command, args, options);

  protected override run(cwd: string, args: string[], options: GitOptions = {}): Promise<Buffer> {
    return this.gitIn(cwd === this.workspaceDir ? this.repository : cwd, args, options);
  }

  private async gitIn(dir: string, args: string[], { input, env }: GitOptions, reads?: string[]): Promise<Buffer> {
    const ended = await this.process(dir, "git", [...AS_TELEMACHUS, ...args], {
      input,
      env: withinIt(dir, env),
      reads,
    });
    if (ended.code === 0) return ended.printed;
    throw new GitFailure(
      `git ${args.find((a) => /^[a-z]/.test(a) && !a.includes("=")) ?? ""} failed in the Run's worktree: ${ended.said.trim()}`,
      ended.code,
      ended.printed.toString("utf8"),
    );
  }

  /** Runs one process in the confinement of a folder, to its end or the Run's. */
  private process(
    cwd: string,
    command: string,
    args: string[],
    {
      input,
      env,
      reads,
      signal = this.trial.signal,
    }: { input?: Buffer; env?: Record<string, string>; reads?: string[]; signal?: AbortSignal },
  ): Promise<{ code: number | null; printed: Buffer; said: string }> {
    signal.throwIfAborted();
    const launch = this.launch(command, args, { cwd, ...(env ? { env } : {}), ...(reads ? { reads } : {}) });
    return new Promise((done, failed) => {
      const child = spawn(launch.command, launch.args, {
        cwd,
        env: launch.env,
        detached: process.platform !== "win32",
      });
      const kill = killGroup(child);
      const printed: Buffer[] = [];
      let size = 0;
      let said = "";
      child.stdout.on("data", (b: Buffer) => {
        size += b.length;
        if (size > MAX_PRINTED) kill();
        else printed.push(b);
      });
      child.stderr.on("data", (b: Buffer) => (said = (said + b.toString("utf8")).slice(-2000)));
      // A command that reads no input may be gone before it is written; its exit says what went wrong.
      child.stdin.on("error", () => {});
      child.stdin.end(input);
      kills.add(kill);
      signal.addEventListener("abort", kill, { once: true });
      // What it left behind, a hook's say, goes with it, and is not waited for.
      child.on("exit", () => {
        kill();
        setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, DRAIN_MS).unref();
      });
      const over = () => {
        kills.delete(kill);
        signal.removeEventListener("abort", kill);
      };
      child.on("error", (e) => {
        over();
        failed(e);
      });
      child.on("close", (code) => {
        over();
        if (signal.aborted) failed(signal.reason);
        else if (size > MAX_PRINTED) done({ code: null, printed: Buffer.alloc(0), said: "it printed too much" });
        else done({ code, printed: Buffer.concat(printed), said });
      });
    });
  }

  /** Has a function of copy-files.js done inside the confinement of a folder, which may then read `reads` too. */
  private async inside<F extends keyof typeof shipped>(
    dir: string,
    does: F,
    what: Parameters<(typeof shipped)[F]>[0],
    { reads, signal }: { reads?: string[]; signal?: AbortSignal } = {},
  ): Promise<Awaited<ReturnType<(typeof shipped)[F]>>> {
    const script = `${await readShipped("copy-files.js")}
let given = "";
for await (const part of process.stdin.setEncoding("utf8")) given += part;
process.stdout.write(JSON.stringify((await ${does}(JSON.parse(given))) ?? null));
`;
    const { code, said, printed } = await this.process(dir, process.execPath, ["--input-type=module", "-e", script], {
      input: Buffer.from(JSON.stringify(what)),
      reads,
      signal,
    });
    // Not the Workflow's doing as far as can be told: a full disk, most likely.
    if (code !== 0) throw new Error(`Files could not be copied for a Parallel Path: ${said.trim()}`);
    return JSON.parse(printed.toString("utf8"));
  }

  /** Copies files into a folder from inside its confinement, which may read what it copies from and nothing more. */
  private copy(into: string, what: Parameters<typeof shipped.copyFiles>[0], signal?: AbortSignal): Promise<void> {
    return this.inside(into, "copyFiles", what, { reads: what.copies.map(({ from }) => from), signal });
  }

  /** The real path of the repository or a clone, as it was before anything ran in it. */
  private real(dir: string): string {
    return this.confinementOf(dir)?.folders?.repository ?? dir;
  }

  /**
   * Makes the clone of a path: a copy of the Trial's git directory, so that git tells it what it tells an ordinary Run's
   * path, with the path's branch checked out. What the Trial had put in its `HOME` and temporary folder is copied too,
   * as an ordinary Run's paths would find it there.
   */
  override async addPathWorktree(wt: RunWorktree): Promise<void> {
    const dir = this.absolute(wt.worktree);
    await mkdir(dir);
    const confinement = await this.trial.confine?.(dir);
    this.paths.set(dir, confinement);
    const [ours, theirs] = [this.trial.confinement?.folders, confinement?.folders];
    await this.copy(dir, {
      copies: [
        { from: this.real(this.repository), to: this.real(dir), paths: [".git"] },
        ...(ours && theirs
          ? [
              { from: ours.home, to: theirs.home, paths: ["."] },
              { from: ours.tmp, to: theirs.tmp, paths: ["."] },
            ]
          : []),
      ],
      folders: (await this.nestedIn(this.record)).map((path) => join(this.real(dir), path)),
    });
    const ref = `refs/heads/${wt.branch}`;
    await this.git(dir, ...OURS_ALONE, "update-ref", ref, wt.baseCommit);
    await this.git(dir, ...OURS_ALONE, "symbolic-ref", "HEAD", ref);
    // The index came with the copy, and is the commit's.
    await this.git(dir, "checkout-index", "-a", "-f", "-u");
  }

  override async copyInto(to: RunWorktree, from: RunWorktree, paths: readonly string[], signal: AbortSignal) {
    if (paths.length === 0) return;
    const [into, source] = [this.absolute(to.worktree), this.absolute(from.worktree)];
    await this.copy(into, { copies: [{ from: this.real(source), to: this.real(into), paths }] }, signal);
  }

  override async nestedStates(wt: RunWorktree, paths: readonly string[]): Promise<Record<string, string>> {
    if (paths.length === 0) return {};
    const dir = this.absolute(wt.worktree);
    return this.inside(dir, "fingerprints", { root: this.real(dir), paths });
  }

  override async placeNested(from: RunWorktree, to: RunWorktree, folders: readonly NestedPlace[]): Promise<void> {
    if (folders.length === 0) return;
    const [source, into] = [this.absolute(from.worktree), this.absolute(to.worktree)];
    const what = { from: this.real(source), to: this.real(into), folders };
    await this.inside(into, "placeNested", what, { reads: [this.real(source)] });
  }

  /** Commits the work of a path in its clone, and brings the commit into the Trial repository. */
  override async commitWork(wt: RunWorktree, message: string, options?: { backOnBranch?: boolean }): Promise<string> {
    const commit = await super.commitWork(wt, message, options);
    const dir = this.absolute(wt.worktree);
    if (dir === this.repository) return commit;
    const from = this.real(dir);
    const fetch = ["fetch", "-q", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-gc"];
    await this.gitIn(this.repository, [...OURS_ALONE, ...fetch, from, `refs/heads/${wt.branch}`], {}, [from]);
    return commit;
  }

  protected override withIndex<T>(work: (env: Record<string, string>) => Promise<T>): Promise<T> {
    const folders = this.trial.confinement?.folders;
    if (!folders) return super.withIndex(work);
    // It goes with the confinement.
    return work({ GIT_INDEX_FILE: join(folders.tmp, `index-${randomBytes(16).toString("hex")}`) });
  }

  /** Removes the clone of a path. Its branch is in there. */
  override async removePath(wt: RunWorktree): Promise<void> {
    const dir = this.absolute(wt.worktree);
    const confinement = this.paths.get(dir);
    this.paths.delete(dir);
    await confinement?.close();
    await removeTrialFolder(this.workspaceDir, wt.worktree);
  }

  /** The Run is over, and nothing is being made or merged. What did not get as far as joining is not kept. */
  async end(): Promise<void> {
    for (const confinement of this.paths.values()) await confinement?.close().catch(() => {});
    this.paths.clear();
    await removePathClones(this.workspaceDir, this.trial.repository);
  }
}
