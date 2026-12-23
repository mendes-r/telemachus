/**
 * Where Benchmarks are kept: the orphan branch `telemachus/benchmarks` of the Workspace's repository (ADR 0019). It is
 * written with git's plumbing only (blobs, a temporary index, trees, commits and a ref update), so the working copy,
 * the index, HEAD and every other branch are never touched, and no checkout is ever made.
 *
 *     <workflow>/settings.yaml          the Benchmark's settings
 *     <workflow>/cases/<case>.yaml      one Benchmark Case
 *     <workflow>/cases/<case>/...       its hidden Grader files, at the paths the Grader finds them in a Trial repository
 *     <workflow>/labels/<label>.yaml    one Calibration Label
 *     <workflow>/runs/<id>.json         the summary of one Measurement
 *                                       (the folder and every JSON key keep their names from before "Benchmark Run" became
 *                                       Measurement, so older records load and older copies still combine)
 *     <workflow>/comparisons/<id>.json  one Comparison of two of them
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineError } from "./runs.js";
import type { TreeFile } from "./workspace-git.js";

export const BENCHMARKS_BRANCH = "telemachus/benchmarks";
const REF = `refs/heads/${BENCHMARKS_BRANCH}`;
/** Where the copy of the branch last fetched from the remote is kept: a ref of Telemachus's own, never pushed. */
export const SHARED_REF = "refs/telemachus/shared/benchmarks";

/** What can name a Workflow's folder on the branch: the same as a Workflow's file name. */
export const FOLDER_NAME = /^[\w][\w.-]*$/;

export const benchmarkFolder = (workflowId: string): string => {
  if (!FOLDER_NAME.test(workflowId) || workflowId.endsWith(".lock") || workflowId.includes(".."))
    throw new EngineError("unknown-benchmark", `No Benchmark "${workflowId}" in this Workspace`);
  return workflowId;
};

const IDENTITY = {
  GIT_AUTHOR_NAME: "Telemachus",
  GIT_AUTHOR_EMAIL: "telemachus@localhost",
  GIT_COMMITTER_NAME: "Telemachus",
  GIT_COMMITTER_EMAIL: "telemachus@localhost",
};

/** Runs git in the Workspace and gives what it printed, as bytes when asked. */
export function plumbing(
  cwd: string,
  args: string[],
  { env = {}, input, timeout }: { env?: Record<string, string>; input?: string | Buffer; timeout?: number } = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      { cwd, encoding: "buffer", maxBuffer: Infinity, timeout, env: { ...process.env, ...IDENTITY, ...env } },
      (error, stdout, stderr) =>
        error
          ? reject(new Error(`git ${args[0]} failed: ${stderr.toString().trim() || error.message}`))
          : resolve(stdout),
    );
    child.stdin?.end(input);
  });
}

/** One change of the branch: files written, and files or whole folders removed, as one commit. */
export interface BranchChange {
  put?: Record<string, string | Buffer>;
  remove?: string[];
  /** Folders removed with everything under them. */
  removeFolders?: string[];
}

export class BenchmarkBranch {
  /** The last write asked for, so that writes made together are made one after another. */
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly workspaceDir: string) {}

  private git(args: string[], options?: Parameters<typeof plumbing>[2]) {
    return plumbing(this.workspaceDir, args, options);
  }

  /** The commit the branch is at, or undefined while nothing has been kept. */
  async head(): Promise<string | undefined> {
    try {
      return (await this.git(["rev-parse", "--verify", "--quiet", REF])).toString().trim();
    } catch {
      return undefined;
    }
  }

  /** The files at or under `prefix` (a folder, or one file; every file without one) at `commit`, by path from the branch's root. */
  async files(prefix?: string, commit?: string): Promise<TreeFile[]> {
    const at = commit ?? (await this.head());
    if (!at) return [];
    const out = (
      await this.git(["ls-tree", "-r", "-z", "--full-tree", at, ...(prefix ? ["--", prefix] : [])])
    ).toString();
    return out
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const tab = entry.indexOf("\t");
        const [mode, , id] = entry.slice(0, tab).split(" ") as [string, string, string];
        return { mode, id, path: entry.slice(tab + 1) };
      });
  }

  /** The text of the blob with this id. */
  async text(id: string): Promise<string> {
    return (await this.git(["cat-file", "blob", id])).toString();
  }

  /** The texts of the blobs with these ids, in their order, read by one git process however many there are. */
  async texts(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const out = await this.git(["cat-file", "--batch"], { input: `${ids.join("\n")}\n` });
    let at = 0;
    return ids.map((id) => {
      // Each blob comes as `<id> blob <size>`, a newline, its bytes and a newline; one not there as `<id> missing`.
      const end = out.indexOf("\n", at);
      const header = out.toString("utf8", at, end);
      const size = / blob (\d+)$/.exec(header)?.[1];
      if (size === undefined) throw new Error(`git cat-file failed: ${header || `no answer for ${id}`}`);
      const start = end + 1;
      at = start + Number(size) + 1;
      return out.toString("utf8", start, at - 1);
    });
  }

  /** A file of the branch, or undefined if it has none there. */
  async read(path: string): Promise<string | undefined> {
    const [found] = (await this.files(path)).filter((f) => f.path === path);
    return found ? this.text(found.id) : undefined;
  }

  /** The names of the Workflows that have a folder on the branch. */
  async folders(): Promise<string[]> {
    const at = await this.head();
    if (!at) return [];
    const out = (await this.git(["ls-tree", "-z", "--full-tree", "--name-only", at])).toString();
    return out.split("\0").filter((name) => FOLDER_NAME.test(name));
  }

  /**
   * Makes `change` one commit on the branch, creating the branch with its first commit when there is none. The branch
   * moves only if nothing else moved it meanwhile, which another writer would have.
   */
  write(change: BranchChange, message: string): Promise<string> {
    const made = this.writing.then(() => this.commit(change, message));
    this.writing = made.catch(() => {});
    return made;
  }

  /**
   * Moves the branch to `commit`, which has to be a descendant of where it is (or any commit, while it has none): the
   * only way the branch moves besides `write`. Refused if something else moved it meanwhile.
   */
  advance(commit: string, from: string | undefined, message: string): Promise<void> {
    const made = this.writing.then(async () => {
      const zero = "0".repeat(commit.length);
      await this.git(["update-ref", "-m", message, REF, commit, from ?? zero]);
    });
    this.writing = made.catch(() => {});
    return made;
  }

  /** Stores contents as blobs, by one git process however many there are, and gives their ids in order. */
  private async store(contents: Array<string | Buffer>, scratch: string): Promise<string[]> {
    if (contents.length === 0) return [];
    const paths = contents.map((_, i) => join(scratch, `blob-${i}`));
    for (const [i, path] of paths.entries()) await writeFile(path, contents[i]!);
    // Without filters, so that the user's line-ending settings change nothing that is stored.
    const out = await this.git(["hash-object", "-w", "--no-filters", "--stdin-paths"], {
      input: `${paths.join("\n")}\n`,
    });
    return out.toString().trim().split("\n");
  }

  private async commit({ put = {}, remove = [], removeFolders = [] }: BranchChange, message: string): Promise<string> {
    const parent = await this.head();
    const scratch = await mkdtemp(join(tmpdir(), "telemachus-index-"));
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    try {
      if (parent) await this.git(["read-tree", parent], { env });
      const lines: string[] = [];
      const gone = [...remove];
      for (const folder of removeFolders) gone.push(...(await this.files(`${folder}/`, parent)).map((f) => f.path));
      const zero = "0".repeat(
        (parent ?? (await this.git(["hash-object", "--stdin"], { input: "" })).toString().trim()).length,
      );
      for (const path of gone) lines.push(`0 ${zero}\t${path}`);
      const ids = await this.store(Object.values(put), scratch);
      Object.keys(put).forEach((path, i) => lines.push(`100644 ${ids[i]}\t${path}`));
      if (lines.length > 0) await this.git(["update-index", "--index-info"], { env, input: `${lines.join("\n")}\n` });
      const tree = (await this.git(["write-tree"], { env })).toString().trim();
      const commit = (await this.git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message]))
        .toString()
        .trim();
      await this.git(["update-ref", "-m", message, REF, commit, parent ?? zero]);
      return commit;
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
}
