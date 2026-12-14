/**
 * Trial repositories (ADR 0015): each Trial runs in a repository of its own that holds one commit with no parent, so
 * that nothing of the Workspace's history, its Benchmarks or other Runs can be read from it.
 */
import { spawn } from "node:child_process";
import { cp, lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BENCHMARK_RUNS_DIR, BENCHMARKS_DIR } from "./benchmarks.js";
import { MODEL_PROFILES_FILE } from "./model-profiles-file.js";
import { KNOWN_SKILL_LOCATIONS } from "./skill-editing.js";
import { declaredBy, skillFilesByName, skillFolder } from "./workflow-versions.js";
import { git, WORKTREES_DIR, type TreeFile, type WorkspaceGit } from "./workspace-git.js";

export const TRIALS_DIR = ".telemachus/trials";

/** What of the Case commit's tree a Trial never gets. */
const LEFT_OUT = [BENCHMARKS_DIR, BENCHMARK_RUNS_DIR, ".telemachus/runs", TRIALS_DIR, WORKTREES_DIR];

/** The commit of a submodule, which is not a file of the repository. */
const SUBMODULE = "160000";

export interface TrialRepository {
  /** Relative to the Workspace root, POSIX separators. */
  path: string;
  /** Its only commit, which the Trial's diff is taken against. */
  baseCommit: string;
}

/** Environment variables that could point a Trial's commands back at the Workspace. */
const LEADS_OUT = /^(GIT_|npm_package_|npm_config_local_prefix$|INIT_CWD$|OLDPWD$|PWD$)/;

/** The environment of a command run in a Trial repository: Telemachus's own, without what leads back to the Workspace. */
export function sealedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !LEADS_OUT.test(name)));
}

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** What a Trial repository holds. */
export interface TrialContent {
  /** The commit whose tree it starts from. */
  commit: string;
  /** The Workflow Version laid over it. Absent in a repository made to check a Grader. */
  overlay?: { version: string; workflowFile: string };
}

/**
 * The files of a Trial: the Case commit's, with the Workflow Version's Workflow file, declared skills (each its whole
 * folder) and Model Profiles file laid over them, and without the Benchmarks and Run records.
 */
async function trialFiles(workspace: WorkspaceGit, { commit, overlay }: TrialContent): Promise<TreeFile[]> {
  const byPath = (files: TreeFile[]) => new Map(files.map((f) => [f.path, f]));
  const files = byPath(await workspace.filesAt(commit));
  const drop = (folder: string) => {
    for (const path of files.keys()) if (under(path, folder)) files.delete(path);
  };
  LEFT_OUT.forEach(drop);
  if (!overlay) return [...files.values()];

  const { version, workflowFile } = overlay;
  const inOverlay = byPath(
    await workspace.filesAt(version, [workflowFile, MODEL_PROFILES_FILE, ...KNOWN_SKILL_LOCATIONS]),
  );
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
  const declared = source ? declaredBy((await workspace.blob(source.id)).toString()).skills : [];
  const read = (tree: Map<string, TreeFile>) => (path: string) => workspace.blob(tree.get(path)!.id);
  // The Case's own copies go first, wherever they are, so none of them is picked over the Workflow Version's.
  const inCase = await skillFilesByName(files.keys(), read(files));
  for (const name of declared) for (const file of inCase.get(name) ?? []) drop(skillFolder(file));
  const inVersion = await skillFilesByName(inOverlay.keys(), read(inOverlay));
  for (const name of declared) {
    const [file] = inVersion.get(name) ?? [];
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
async function inTrial(
  dir: string,
  args: string[],
  input?: string | Buffer,
  gitDir = join(dir, ".git"),
): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const config = [
    "user.name=Telemachus",
    "user.email=telemachus@localhost",
    "core.hooksPath=/dev/null",
    "commit.gpgSign=false",
  ];
  const all = [`--git-dir=${gitDir}`, `--work-tree=${dir}`, ...config.flatMap((c) => ["-c", c]), ...args];
  return (await gitWithInput(dir, all, input, env)).toString("utf8");
}

export async function createTrialRepository(
  workspaceDir: string,
  workspace: WorkspaceGit,
  { id, ...content }: TrialContent & { id: string },
): Promise<TrialRepository> {
  const files = await trialFiles(workspace, content);
  // A folder of its own, so that the repositories of other Trials are not its neighbours.
  const path = `${TRIALS_DIR}/${id}/repository`;
  const dir = join(workspaceDir, path);
  try {
    await build(workspaceDir, dir, files);
    await cp(join(dir, ".git"), ownGitDir(dir), { recursive: true });
  } catch (e) {
    await removeTrialRepository(workspaceDir, path);
    throw e;
  }
  return { path, baseCommit: (await inTrial(dir, ["rev-parse", "HEAD"])).trim() };
}

/** Makes `dir` a repository whose one commit holds `files` of the Workspace's repository, and checks them out. */
async function build(workspaceDir: string, dir: string, files: TreeFile[]) {
  await mkdir(dir, { recursive: true });
  // The Workspace must not pick up the repositories nested in it.
  await writeFile(join(workspaceDir, TRIALS_DIR, ".gitignore"), "*\n");
  const format = (await git(workspaceDir, "rev-parse", "--show-object-format")).trim();
  await inTrial(dir, ["init", "-q", ...(format === "sha1" ? [] : [`--object-format=${format}`])]);
  // A confined Trial has a HOME of its own, so the Operator's name is not there to commit with.
  await inTrial(dir, ["config", "user.name", "Telemachus"]);
  await inTrial(dir, ["config", "user.email", "telemachus@localhost"]);
  // Only the content of these files is copied: no commit, tree or other blob of the Workspace.
  const blobs = [...new Set(files.filter((f) => f.mode !== SUBMODULE).map((f) => f.id))];
  const pack = await gitWithInput(
    workspaceDir,
    ["pack-objects", "-q", "--stdout"],
    blobs.map((b) => `${b}\n`).join(""),
  );
  await inTrial(dir, ["unpack-objects", "-q"], pack);
  const index = files.map((f) => `${f.mode} ${f.id}\t${f.path}\0`).join("");
  await inTrial(dir, ["update-index", "-z", "--index-info"], index);
  await inTrial(dir, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "Initial commit"]);
  await inTrial(dir, ["checkout-index", "-a", "-f"]);
}

/** Applies a patch to a Trial repository's files. */
export async function applyPatch(workspaceDir: string, { path }: TrialRepository, patch: string): Promise<void> {
  const ended = patch.endsWith("\n") ? patch : `${patch}\n`;
  await inTrial(join(workspaceDir, path), ["apply", "--whitespace=nowarn"], ended);
}

/**
 * The git directory Telemachus keeps for itself, beside the repository and out of the Trial's reach: what a Trial writes
 * into its own `.git/config` would otherwise be run by Telemachus's git, outside the sandbox.
 */
const ownGitDir = (repository: string) => join(dirname(repository), "git");

/**
 * Everything the Trial changed since its repository was made, committed by the Trial or not, as a unified diff. The
 * repository's `.git` is left as Telemachus's own, so that nobody who looks into it afterwards runs the Trial's either.
 */
export async function trialDiff(workspaceDir: string, { path, baseCommit }: TrialRepository): Promise<string> {
  const dir = join(workspaceDir, path);
  const own = ownGitDir(dir);
  if (!(await lstat(dir)).isDirectory()) throw new Error("The Trial repository is no longer a directory");
  try {
    await inTrial(dir, ["add", "-A"], undefined, own);
    return await inTrial(dir, ["diff", "--cached", "--no-ext-diff", "--no-textconv", baseCommit], undefined, own);
  } finally {
    await rm(join(dir, ".git"), { recursive: true, force: true });
    await rename(own, join(dir, ".git"));
  }
}

/** Removes a Trial repository and the folder it has to itself. */
export async function removeTrialRepository(workspaceDir: string, path: string): Promise<void> {
  await rm(join(workspaceDir, dirname(path)), { recursive: true, force: true });
}
