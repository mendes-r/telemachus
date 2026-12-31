/**
 * Sharing the Benchmarks branch with the team (ADR 0019). This is the only place Telemachus fetches or pushes,
 * and it does so for `telemachus/benchmarks` alone. All else it merges is a Run's own branches (workspace-git.ts).
 *
 *  - a fetch brings the remote's copy of that one branch into `refs/telemachus/shared/benchmarks`, a ref of its own;
 *  - a push sends the local branch to `refs/heads/telemachus/benchmarks` of the remote, never forced, and only when
 *    the Designer clicks Share;
 *  - two diverged copies are combined by a merge commit on the branch, made from the trees without any checkout.
 *    Each Benchmark Case and each summary is a file of its own, so only a Case changed on both sides conflicts; the
 *    Designer picks a side for it.
 *
 * The remote is addressed by its URL, so no remote-tracking ref of the Designer's is updated, and no other branch of
 * theirs is read or moved.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BENCHMARKS_BRANCH, plumbing, SHARED_REF, type BenchmarkBranch } from "./benchmark-branch.js";
import { EngineError } from "./runs.js";
import type { TreeFile } from "./workspace-git.js";

/** A Case (or other file) the two copies changed differently, for the Designer to pick a side of. */
export interface SharingConflict {
  /** What a pick is made for: `<workflow>/cases/<case>` for a Case with its hidden files, else the file's path. */
  key: string;
  workflow: string;
  case?: string;
  /** The Case file, or the file, as this machine has it; undefined where it is removed. */
  mine?: string;
  /** The same as the shared copy has it. */
  theirs?: string;
}

export interface SharingStatus {
  /** The branch the Benchmarks are kept on. */
  branch: string;
  /** The remote it is shared with; undefined while the Workspace has none. */
  remote?: string;
  /** Cases only this machine has, or has changed since the shared copy. */
  notShared: number;
  /** Cases of the shared copy that were not frozen on this machine. */
  fromTeammates: number;
  /** Set when the last fetch or push failed, and why. */
  problem?: string;
  conflicts: SharingConflict[];
}

export type SharingPick = "mine" | "theirs";

const CASE_PATH = /^([^/]+)\/cases\/([A-Za-z0-9][A-Za-z0-9_-]*)(\.ya?ml|\/.*)?$/;

/** What a file is picked by: its Case, with the hidden files of the Case, or itself. */
function groupOf(path: string): { key: string; workflow: string; case?: string } {
  const m = CASE_PATH.exec(path);
  if (m) return { key: `${m[1]}/cases/${m[2]}`, workflow: m[1]!, case: m[2]! };
  return { key: path, workflow: path.split("/")[0]! };
}

const caseId = (path: string) => /^[^/]+\/cases\/([A-Za-z0-9][A-Za-z0-9_-]*)\.ya?ml$/.exec(path)?.[1];

export class BenchmarkSharing {
  private problem: string | undefined;

  constructor(
    private readonly workspaceDir: string,
    private readonly branch: BenchmarkBranch,
  ) {}

  private git(args: string[], options?: Parameters<typeof plumbing>[2]) {
    return plumbing(this.workspaceDir, args, options);
  }

  private async rev(ref: string): Promise<string | undefined> {
    try {
      return (await this.git(["rev-parse", "--verify", "--quiet", ref])).toString().trim();
    } catch {
      return undefined;
    }
  }

  /** The remote the Benchmarks are shared with: `origin`, else the first the Workspace has. */
  private async remote(): Promise<string | undefined> {
    const names = (await this.git(["remote"])).toString().split("\n").filter(Boolean);
    return names.includes("origin") ? "origin" : names[0];
  }

  private async url(remote: string, push = false): Promise<string> {
    return (await this.git(["remote", "get-url", ...(push ? ["--push"] : []), remote])).toString().trim();
  }

  /** Every file of a commit, by path. */
  private async tree(commit: string | undefined): Promise<Map<string, TreeFile>> {
    return new Map((commit ? await this.branch.files(undefined, commit) : []).map((f) => [f.path, f]));
  }

  private async base(a: string, b: string): Promise<string | undefined> {
    try {
      return (await this.git(["merge-base", a, b])).toString().trim() || undefined;
    } catch {
      return undefined;
    }
  }

  /** Cases by id, with the blob of their file. */
  private cases(tree: Map<string, TreeFile>) {
    return new Map([...tree.values()].flatMap((f) => (caseId(f.path) ? [[f.path, f.id] as const] : [])));
  }

  /** How the two copies combine: the files of the result, and the groups that need a pick. */
  private async plan(mine: string, theirs: string) {
    const [m, t] = [await this.tree(mine), await this.tree(theirs)];
    const baseCommit = await this.base(mine, theirs);
    const b = await this.tree(baseCommit);
    const paths = new Set([...m.keys(), ...t.keys()]);
    const merged = new Map<string, TreeFile | undefined>();
    const conflicting = new Set<string>();
    for (const path of paths) {
      const [x, y, o] = [m.get(path), t.get(path), b.get(path)];
      if (x?.id === y?.id) merged.set(path, x);
      else if (x?.id === o?.id) merged.set(path, y);
      else if (y?.id === o?.id) merged.set(path, x);
      else conflicting.add(groupOf(path).key);
    }
    return { mine: m, theirs: t, merged, conflicting };
  }

  private async conflicts(plan: Awaited<ReturnType<BenchmarkSharing["plan"]>>): Promise<SharingConflict[]> {
    const out: SharingConflict[] = [];
    for (const key of [...plan.conflicting].sort()) {
      const group = groupOf(key);
      const main = group.case ? `${key}.yaml` : key;
      const text = async (side: Map<string, TreeFile>) => {
        const f = side.get(main) ?? side.get(`${key}.yml`);
        return f ? this.branch.text(f.id) : undefined;
      };
      out.push({ ...group, key, mine: await text(plan.mine), theirs: await text(plan.theirs) });
    }
    return out;
  }

  /** The commit of a merge: the files `files`, with the local branch and the shared copy as parents. */
  private async mergeCommit(mine: string, theirs: string, files: TreeFile[]): Promise<string> {
    const scratch = await mkdtemp(join(tmpdir(), "telemachus-index-"));
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    try {
      const lines = files.map((f) => `${f.mode} ${f.id}\t${f.path}`);
      if (lines.length > 0)
        await this.git(["update-index", "--add", "--index-info"], { env, input: `${lines.join("\n")}\n` });
      const tree = (await this.git(["write-tree"], { env })).toString().trim();
      return (await this.git(["commit-tree", tree, "-p", mine, "-p", theirs, "-m", "Combine the shared Benchmarks"]))
        .toString()
        .trim();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  /** Where the local branch and the shared copy are, and what that says. No network. */
  async status(): Promise<SharingStatus> {
    const [mine, theirs, remote] = [await this.branch.head(), await this.rev(SHARED_REF), await this.remote()];
    const [m, t] = [await this.tree(mine), await this.tree(theirs)];
    const own = this.cases(m);
    const shared = this.cases(t);
    const notShared = [...own].filter(([path, id]) => shared.get(path) !== id).length;
    let fromTeammates = 0;
    for (const path of shared.keys()) {
      const id = caseId(path)!;
      if (!(await this.rev(`refs/telemachus/cases/${id}/result`))) fromTeammates++;
    }
    const diverged =
      mine &&
      theirs &&
      mine !== theirs &&
      !(await this.isAncestor(mine, theirs)) &&
      !(await this.isAncestor(theirs, mine));
    const conflicts = diverged ? await this.conflicts(await this.plan(mine!, theirs!)) : [];
    return {
      branch: BENCHMARKS_BRANCH,
      ...(remote ? { remote } : {}),
      notShared,
      fromTeammates,
      ...(this.problem ? { problem: this.problem } : {}),
      conflicts,
    };
  }

  private async isAncestor(a: string, b: string) {
    try {
      await this.git(["merge-base", "--is-ancestor", a, b]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fetches the remote's copy of the branch, then brings the local branch up to it: moved forward when it is behind,
   * combined when it has diverged and no Case conflicts. A remote that can't be reached is a `problem` of the status,
   * not an error: the Benchmarks work offline.
   */
  async fetch(): Promise<SharingStatus> {
    const remote = await this.remote();
    this.problem = undefined;
    if (remote) {
      try {
        await this.git(
          [
            "fetch",
            "--no-tags",
            "--no-write-fetch-head",
            "--no-recurse-submodules",
            "--no-auto-maintenance",
            await this.url(remote),
            `+refs/heads/${BENCHMARKS_BRANCH}:${SHARED_REF}`,
          ],
          { env: { GIT_TERMINAL_PROMPT: "0" }, timeout: 60_000 },
        );
      } catch (e) {
        const why = (e as Error).message;
        // A remote that has no copy yet is not a failure.
        if (!/couldn't find remote ref/i.test(why)) this.problem = why.replace(/^git fetch failed: /, "");
      }
      await this.bringUp();
    }
    return this.status();
  }

  private async bringUp(): Promise<void> {
    const [mine, theirs] = [await this.branch.head(), await this.rev(SHARED_REF)];
    if (!theirs || mine === theirs) return;
    if (!mine || (await this.isAncestor(mine, theirs)))
      return this.branch.advance(theirs, mine, "Fetch the shared Benchmarks");
    if (await this.isAncestor(theirs, mine)) return;
    const plan = await this.plan(mine, theirs);
    if (plan.conflicting.size > 0) return;
    await this.combine(mine, theirs, plan, {});
  }

  private async combine(
    mine: string,
    theirs: string,
    plan: Awaited<ReturnType<BenchmarkSharing["plan"]>>,
    picks: Record<string, SharingPick>,
  ) {
    const files = new Map<string, TreeFile>();
    for (const [path, f] of plan.merged) if (f) files.set(path, f);
    for (const key of plan.conflicting) {
      const pick = picks[key]!;
      const side = pick === "mine" ? plan.mine : plan.theirs;
      for (const path of new Set([...plan.mine.keys(), ...plan.theirs.keys()])) {
        if (groupOf(path).key !== key) continue;
        files.delete(path);
        const f = side.get(path);
        if (f) files.set(path, f);
      }
    }
    const commit = await this.mergeCommit(mine, theirs, [...files.values()]);
    await this.branch.advance(commit, mine, "Combine the shared Benchmarks");
  }

  /** Combines the two copies as the Designer picked for each conflicting Case. */
  async resolve(picks: Record<string, SharingPick>): Promise<SharingStatus> {
    const [mine, theirs] = [await this.branch.head(), await this.rev(SHARED_REF)];
    if (!mine || !theirs) return this.status();
    const plan = await this.plan(mine, theirs);
    const missing = [...plan.conflicting].filter((key) => picks[key] !== "mine" && picks[key] !== "theirs");
    if (missing.length > 0)
      throw new EngineError(
        "invalid-benchmark",
        `Choose which copy to keep for each of these: ${missing.join(", ")}`,
        missing,
      );
    await this.combine(mine, theirs, plan, picks);
    return this.status();
  }

  /** Pushes the branch, after fetching and combining. Only the Designer's click on Share calls this. */
  async share(): Promise<SharingStatus> {
    const remote = await this.remote();
    if (!remote)
      throw new EngineError("benchmarks-not-shareable", "This Workspace has no remote to share the Benchmarks with.");
    const status = await this.fetch();
    if (status.conflicts.length > 0)
      throw new EngineError(
        "benchmark-conflicts",
        "Before sharing, choose which copy to keep of what was changed on both.",
        status.conflicts.map((c) => c.key),
      );
    const head = await this.branch.head();
    if (!head) throw new EngineError("benchmarks-not-shareable", "There are no Benchmarks to share yet.");
    if ((await this.rev(SHARED_REF)) !== head) {
      try {
        await this.git(
          ["push", "--no-verify", await this.url(remote, true), `${head}:refs/heads/${BENCHMARKS_BRANCH}`],
          {
            env: { GIT_TERMINAL_PROMPT: "0" },
            timeout: 60_000,
          },
        );
      } catch (e) {
        throw new EngineError(
          "benchmark-share-failed",
          `The Benchmarks were not shared: ${(e as Error).message.replace(/^git push failed: /, "")}`,
        );
      }
      await this.git(["update-ref", SHARED_REF, head]);
    }
    return this.status();
  }
}
