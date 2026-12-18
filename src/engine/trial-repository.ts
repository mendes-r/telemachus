/**
 * Trial repositories (ADR 0020): each Trial runs in a clone of its own that holds the Workspace's history up to the
 * Case's commit and nothing after it, with the Setup laid over it as uncommitted changes. It lies where a Run's worktree
 * would, on a branch named as a Run's would be.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { BENCHMARK_RESULTS_DIR, BENCHMARK_RUNS_DIR, BENCHMARKS_DIR, type CaseStart } from "./benchmarks.js";
import type { Confinement } from "./confinement.js";
import { MODEL_PROFILES_FILE } from "./model-profiles-file.js";
import type { SetupFile } from "./setup.js";
import { declaredBy, skillFilesByName, skillFolder } from "./workflow-versions.js";
import { git, runBranch, runWorktree, WORKTREES_DIR, type TreeFile, type WorkspaceGit } from "./workspace-git.js";

/** What a Trial keeps beside its repository, out of its reach: Telemachus's own git directory, and its `HOME`. */
export const TRIALS_DIR = ".telemachus/trials";

/** What of the Case's starting tree a Trial never gets. */
const LEFT_OUT = [
  BENCHMARKS_DIR,
  BENCHMARK_RUNS_DIR,
  BENCHMARK_RESULTS_DIR,
  ".telemachus/runs",
  TRIALS_DIR,
  WORKTREES_DIR,
];

/** The commit of a submodule, which is not a file of the repository. */
const SUBMODULE = "160000";

export interface TrialRepository {
  /** Relative to the Workspace root, POSIX separators. */
  path: string;
  /** The tree the Trial's diff is taken against: the commit's own, with the Setup laid over it. */
  baseTree: string;
}

/** Environment variables that could point a Trial's commands back at the Workspace. */
const LEADS_OUT = /^(GIT_|npm_package_|npm_config_local_prefix$|INIT_CWD$|OLDPWD$|PWD$)/;

/** The environment of a command run in a Trial repository: Telemachus's own, without what leads back to the Workspace. */
export function sealedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !LEADS_OUT.test(name)));
}

/**
 * How a process of a Trial or its Grader is launched: in its Trial Confinement, or, in an unconfined Benchmark Run, with
 * the environment merely sealed off the Workspace.
 */
export function trialLaunch(confinement: Confinement | undefined): Confinement["wrap"] {
  if (confinement) return confinement.wrap;
  return (command, args, { env = {} }) => ({
    command,
    args,
    env: { ...(sealedEnv(process.env) as Record<string, string>), ...env },
  });
}

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** Whether a file of a commit is one a Trial starting there gets: not a submodule, and not of Telemachus's own records. */
export const carriedIntoTrials = ({ mode, path }: Pick<TreeFile, "mode" | "path">) =>
  mode !== SUBMODULE && !LEFT_OUT.some((folder) => under(path, folder));

/** What a Trial repository holds. */
export interface TrialContent {
  /** The commit whose history it holds, or the Starting Files that are its one commit. */
  start: CaseStart;
  /** The Setup laid over it, as it was when the Benchmark Run started. Absent in a repository made to check a Grader. */
  overlay?: { files: readonly SetupFile[]; workflowFile: string };
}

/** A file of a Trial repository: one of the Workspace's repository, or a Setup's own, held in memory. */
type TrialFile = TreeFile | (Omit<TreeFile, "id"> & { content: Buffer });

const hasContent = (file: TrialFile): file is Extract<TrialFile, { content: Buffer }> => "content" in file;

/**
 * The files of a Trial: the Case commit's or its Starting Files, with the Setup's Workflow file, declared skills (each
 * its whole folder) and Model Profiles file laid over them, and without the Benchmarks and Run records.
 */
async function trialFiles(workspace: WorkspaceGit, { start, overlay }: TrialContent): Promise<TrialFile[]> {
  const byPath = <T extends { path: string }>(files: T[]) => new Map(files.map((f) => [f.path, f]));
  const files = byPath<TrialFile>("files" in start ? start.files : await workspace.filesAt(start.commit));
  const drop = (folder: string) => {
    for (const path of files.keys()) if (under(path, folder)) files.delete(path);
  };
  LEFT_OUT.forEach(drop);
  if (!overlay) return [...files.values()];

  const { workflowFile } = overlay;
  const inOverlay = byPath(overlay.files.map(({ path, mode, content }) => ({ path, mode, content })));
  const lay = (folder: string) => {
    drop(folder);
    for (const [path, file] of inOverlay) if (under(path, folder)) files.set(path, file);
  };
  // A Workflow file of the same id with the other extension would be taken for the same Workflow.
  const stem = workflowFile.replace(/\.ya?ml$/, "");
  drop(`${stem}.yaml`);
  drop(`${stem}.yml`);
  lay(workflowFile);
  lay(MODEL_PROFILES_FILE);

  const source = inOverlay.get(workflowFile);
  const declared = source ? declaredBy(source.content.toString()).skills : [];
  const read = (tree: Map<string, TrialFile>) => async (path: string) => {
    const file = tree.get(path)!;
    return hasContent(file) ? file.content.toString() : workspace.blob(file.id);
  };
  // The Case's own copies go first, wherever they are, so none of them is picked over the Setup's.
  const inCase = await skillFilesByName(files.keys(), read(files));
  for (const name of declared) for (const file of inCase.get(name) ?? []) drop(skillFolder(file));
  const inSetup = await skillFilesByName(inOverlay.keys(), read(inOverlay));
  for (const name of declared) {
    const [file] = inSetup.get(name) ?? [];
    if (file) lay(skillFolder(file));
  }
  return [...files.values()];
}

/** Runs git in `cwd` with `input` on its standard input, and returns what it printed. */
function gitWithInput(
  cwd: string,
  args: string[],
  input: string | Buffer = "",
  env: NodeJS.ProcessEnv = process.env,
): Promise<Buffer> {
  return new Promise((done, failed) => {
    const child = spawn("git", args, { cwd, env });
    const out: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => errors.push(b));
    child.on("error", failed);
    child.on("close", (code) =>
      code === 0
        ? done(Buffer.concat(out))
        : failed(new Error(`git ${args[0]} failed: ${Buffer.concat(errors).toString("utf8").trim()}`)),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/**
 * git on the Trial repository itself: never on an enclosing one, even when a Trial has removed its `.git`, or when
 * Telemachus's environment names a repository of its own.
 */
const inTrial = async (dir: string, args: string[], input?: string | Buffer, gitDir?: string) =>
  (await inTrialBytes(dir, args, input, gitDir)).toString("utf8");

function inTrialBytes(
  dir: string,
  args: string[],
  input?: string | Buffer,
  gitDir = join(dir, ".git"),
): Promise<Buffer> {
  // Nobody's configuration but the repository's: a filter or monitor named there by a relative path would be a file
  // of the Trial's.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_ATTR_NOSYSTEM: "1",
  };
  const config = [
    "core.attributesFile=/dev/null",
    "core.excludesFile=/dev/null",
    "core.fsmonitor=false",
    "user.name=Telemachus",
    "user.email=telemachus@localhost",
    "core.hooksPath=/dev/null",
    "commit.gpgSign=false",
  ];
  const all = [`--git-dir=${gitDir}`, `--work-tree=${dir}`, ...config.flatMap((c) => ["-c", c]), ...args];
  return gitWithInput(dir, all, input, env);
}

export async function createTrialRepository(
  workspaceDir: string,
  workspace: WorkspaceGit,
  { id, ...content }: TrialContent & { id: string },
): Promise<TrialRepository> {
  const files = await trialFiles(workspace, content);
  const path = runWorktree(id);
  const dir = join(workspaceDir, path);
  try {
    // The Workspace must not pick up the repositories nested in it.
    for (const folder of [TRIALS_DIR, WORKTREES_DIR]) {
      await mkdir(join(workspaceDir, folder), { recursive: true });
      await writeFile(join(workspaceDir, folder, ".gitignore"), "*\n");
    }
    await mkdir(dir);
    const baseTree = await build(workspaceDir, dir, id, content.start, files);
    await cp(join(dir, ".git"), ownGitDir(dir), { recursive: true });
    // Its index holds the tree the diff is taken against, with nothing of what the Case commit has and the Trial lacks.
    await inTrial(dir, ["read-tree", baseTree], undefined, ownGitDir(dir));
    return { path, baseTree };
  } catch (e) {
    await removeTrialRepository(workspaceDir, path);
    throw e;
  }
}

/**
 * Makes `dir` a clone of the Workspace's history up to the commit the Case starts at, and nothing else, on the branch of
 * a Run with this id; or, for Starting Files, a repository of one commit. `files` are laid over it, uncommitted, and
 * their tree is returned. A submodule is left as an empty folder, and no entry of the tree: git looks inside one for
 * changes, and runs what it finds configured there.
 */
async function build(workspaceDir: string, dir: string, id: string, start: CaseStart, files: TrialFile[]) {
  const format = (await git(workspaceDir, "rev-parse", "--show-object-format")).trim();
  await inTrial(dir, ["init", "-q", ...(format === "sha1" ? [] : [`--object-format=${format}`])]);
  const branch = `refs/heads/${runBranch(id)}`;
  await inTrial(dir, ["symbolic-ref", "HEAD", branch]);
  // A confined Trial has a HOME of its own, so the Operator's name is not there to commit with.
  await inTrial(dir, ["config", "user.name", "Telemachus"]);
  await inTrial(dir, ["config", "user.email", "telemachus@localhost"]);
  const held = files.filter((f) => f.mode !== SUBMODULE);
  // A Setup's files come from the kept copy, not from the Workspace's repository.
  const ids = new Map<TrialFile, string>();
  const idOf = async (f: TrialFile) => {
    if (!hasContent(f)) return f.id;
    if (!ids.has(f)) ids.set(f, (await inTrial(dir, ["hash-object", "-w", "--stdin"], f.content)).trim());
    return ids.get(f)!;
  };
  if ("commit" in start) {
    // Every object that commit reaches, and none other: no later commit, no other branch.
    const pack = await gitWithInput(workspaceDir, ["pack-objects", "-q", "--revs", "--stdout"], `${start.commit}\n`);
    await inTrial(dir, ["unpack-objects", "-q"], pack);
    await inTrial(dir, ["update-ref", branch, start.commit]);
  } else {
    // Only the content of these files is copied: no commit, tree or other blob of the Workspace.
    const blobs = [...new Set(held.flatMap((f) => (hasContent(f) ? [] : [f.id])))];
    const pack = await gitWithInput(
      workspaceDir,
      ["pack-objects", "-q", "--stdout"],
      blobs.map((b) => `${b}\n`).join(""),
    );
    await inTrial(dir, ["unpack-objects", "-q"], pack);
  }
  await inTrial(dir, ["read-tree", "--empty"]);
  await inTrial(
    dir,
    ["update-index", "-z", "--index-info"],
    (await Promise.all(held.map(async (f) => `${f.mode} ${await idOf(f)}\t${f.path}\0`))).join(""),
  );
  await inTrial(dir, ["checkout-index", "-a", "-f"]);
  const baseTree = (await inTrial(dir, ["write-tree"])).trim();
  if (!("commit" in start))
    await inTrial(dir, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "Initial commit"]);
  // The index is the commit's, so that what was laid over it shows as changes of the working tree.
  await inTrial(dir, ["read-tree", "HEAD"]);
  // What the commit holds of Telemachus's own records, and its submodules, is left out of the files, not reported as removed.
  const left = (await inTrial(dir, ["ls-files", "-s", "-z"]))
    .split("\0")
    .filter(Boolean)
    .map((line) => ({ mode: line.split(" ")[0]!, path: line.split("\t")[1]! }))
    .filter((entry) => !carriedIntoTrials(entry));
  if (left.length > 0)
    await inTrial(dir, ["update-index", "-z", "--skip-worktree", "--stdin"], left.map((e) => `${e.path}\0`).join(""));
  for (const { path } of files.filter((f) => f.mode === SUBMODULE)) await mkdir(join(dir, path), { recursive: true });
  return baseTree;
}

/** Applies a patch to a Trial repository's files. */
export async function applyPatch(workspaceDir: string, { path }: TrialRepository, patch: string): Promise<void> {
  const ended = patch.endsWith("\n") ? patch : `${patch}\n`;
  await inTrial(join(workspaceDir, path), ["apply", "--whitespace=nowarn"], ended);
}

/**
 * The Trial's id of a repository's path, relative to the Workspace root or absolute: a Run's worktree, or where the
 * repository was moved to, in a folder of the Trial's own.
 */
function trialId(repository: string) {
  const parent = dirname(repository);
  return parent.endsWith(WORKTREES_DIR) ? basename(repository).replace(/^run-/, "") : basename(parent);
}

/** The folder, out of the Trial's reach, where its `HOME` and Telemachus's own git directory are. */
export function trialFolder(repository: string) {
  const parent = dirname(repository);
  return parent.endsWith(WORKTREES_DIR) ? join(dirname(parent), "trials", trialId(repository)) : parent;
}

/**
 * The git directory Telemachus keeps for itself, out of the Trial's reach: what a Trial writes into its own
 * `.git/config` would otherwise be run by Telemachus's git, outside the sandbox.
 */
const ownGitDir = (repository: string) => join(trialFolder(repository), "git");

/** Gives back the folders a Trial made read-only, in which nothing could be replaced or removed. No link is followed. */
async function makeWritable(folder: string): Promise<void> {
  await chmod(folder, (await lstat(folder)).mode | 0o700);
  for (const entry of await readdir(folder, { withFileTypes: true }))
    if (entry.isDirectory()) await makeWritable(join(folder, entry.name));
}

/**
 * Removes every `.git` under `folder` but `kept`, at any depth and however its letters are cased, without following a
 * link. git takes a folder that holds one for a repository of its own, reads its configuration and runs what that names.
 */
async function removeGitDirs(folder: string, kept: string): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (path === kept) continue;
    // HFS+ finds `.git` in a name with characters it ignores among its letters.
    if (entry.name.replace(/\p{Default_Ignorable_Code_Point}/gu, "").toLowerCase() === ".git")
      await rm(path, { recursive: true, force: true });
    else if (entry.isDirectory()) await removeGitDirs(path, kept);
  }
}

/**
 * Stages everything the Trial left, with Telemachus's git directory. A repository the Trial made inside its own is
 * first made a folder of files like any other: nothing of its configuration is run, and its files are in the diff.
 */
async function stageAll(dir: string, gitDir = join(dir, ".git")) {
  await makeWritable(dir);
  await removeGitDirs(dir, gitDir);
  await inTrial(dir, ["add", "-A"], undefined, gitDir);
}

/**
 * Everything the Trial changed since its repository was made, committed by the Trial or not, as a unified diff. The
 * repository's `.git` is left as Telemachus's own, so that nobody who looks into it afterwards runs the Trial's either.
 */
export async function trialDiff(workspaceDir: string, { path, baseTree }: TrialRepository): Promise<string> {
  const dir = join(workspaceDir, path);
  const own = ownGitDir(dir);
  if (!(await lstat(dir)).isDirectory()) throw new Error("The Trial repository is no longer a directory");
  try {
    await stageAll(dir, own);
    return await inTrial(dir, ["diff", "--cached", "--no-ext-diff", "--no-textconv", baseTree], undefined, own);
  } finally {
    await rm(join(dir, ".git"), { recursive: true, force: true });
    await rename(own, join(dir, ".git"));
  }
}

/** A file the Trial added, changed or deleted. */
export interface TrialChange {
  path: string;
  status: "added" | "changed" | "deleted";
  /** Its size in bytes and, unless it is too large to read, what it holds now: a symbolic link's is its target. */
  size: number;
  content?: Buffer;
  link?: true;
}

const LARGEST_READ = 1_000_000;
const SYMLINK = "120000";

/** The files a Trial changed, read from git's copy of them, so that no link the Trial made is followed. */
export async function trialChanges(workspaceDir: string, { path, baseTree }: TrialRepository): Promise<TrialChange[]> {
  const dir = join(workspaceDir, path);
  await stageAll(dir);
  const raw = (await inTrial(dir, ["diff", "--cached", "--raw", "-z", "--no-renames", "--abbrev=64", baseTree])).split(
    "\0",
  );
  const changes: TrialChange[] = [];
  // Pairs of ":<old mode> <new mode> <old id> <new id> <status>" and a path.
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , id, letter] = raw[i]!.split(" ");
    const file = raw[i + 1]!;
    if (letter === "D" || mode === SUBMODULE) {
      changes.push({ path: file, status: letter === "D" ? "deleted" : "changed", size: 0 });
      continue;
    }
    const size = Number(await inTrial(dir, ["cat-file", "-s", id!]));
    changes.push({
      path: file,
      status: letter === "A" ? "added" : "changed",
      size,
      ...(size > LARGEST_READ ? {} : { content: await inTrialBytes(dir, ["cat-file", "blob", id!]) }),
      ...(mode === SYMLINK ? { link: true as const } : {}),
    });
  }
  return changes;
}

const fresh = (path: string) => `${path}-${randomBytes(16).toString("hex")}`;

/**
 * Copies a tree as new files: every one is a new inode, so that whoever holds one of the old ones open holds nothing of
 * the copy's. No link is followed, and pipes and sockets are left behind.
 */
async function copyAnew(from: string, to: string): Promise<void> {
  const found = await lstat(from);
  if (found.isSymbolicLink()) return symlink(await readlink(from), to);
  const mode = found.mode & 0o7777;
  if (found.isDirectory()) {
    await mkdir(to);
    // A folder or file the Trial made unreadable is copied as such.
    await chmod(from, mode | 0o700);
    for (const name of await readdir(from)) await copyAnew(join(from, name), join(to, name));
  } else if (found.isFile()) {
    if (!(mode & 0o400)) await chmod(from, mode | 0o400);
    await copyFile(from, to, constants.COPYFILE_FICLONE);
  } else return;
  await chmod(to, mode);
  await utimes(to, found.atime, found.mtime);
}

/**
 * Moves a confined Trial repository to where nothing still running can reach it, before Telemachus reads or grades what
 * is in it. A Trial can leave a process behind that no group kill reaches, and on macOS nothing else ends it either;
 * its sandbox allows the path the repository had, and no other. The path is left as a link to the new one, so that
 * what names it (a virtual environment's scripts, say) still works for a Grader: the old sandbox is judged by where the
 * link leads.
 *
 * `from` and the path returned are relative to the Workspace root.
 */
export async function moveOutOfReach(workspaceDir: string, repository: TrialRepository): Promise<TrialRepository> {
  const from = join(workspaceDir, repository.path);
  const path = fresh(join(TRIALS_DIR, trialId(repository.path), "repository"));
  const to = join(workspaceDir, path);
  const aside = fresh(`${from}-aside`);
  // From here on nothing in it can be moved or replaced by path, so the copy follows no link slipped in under it.
  await rename(from, aside);
  await copyAnew(aside, to);
  await rm(aside, { recursive: true, force: true });
  await symlink(to, from).catch(() => {});
  return { ...repository, path };
}

/** Removes a Trial repository, wherever it was moved to, and what it has beside it. */
export async function removeTrialRepository(workspaceDir: string, path: string): Promise<void> {
  const id = trialId(path);
  // What a Trial or its Grader left running could go on writing into it, so that it is never empty.
  const aside = join(workspaceDir, TRIALS_DIR);
  await mkdir(aside, { recursive: true });
  for (const target of [runWorktree(id), join(TRIALS_DIR, id)]) {
    let folder = join(workspaceDir, target);
    // The old path of a moved repository is a link, which is removed and not followed.
    if ((await lstat(folder).catch(() => undefined))?.isSymbolicLink()) {
      await rm(folder, { force: true });
      continue;
    }
    const doomed = fresh(join(aside, ".removing"));
    if (
      await rename(folder, doomed).then(
        () => true,
        () => false,
      )
    )
      folder = doomed;
    // A Trial or a Grader can leave folders read-only, in its HOME too: Go's module cache is so.
    await makeWritable(folder).catch(() => {});
    await rm(folder, { recursive: true, force: true });
  }
}
