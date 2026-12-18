/**
 * A Case's Starting Files and hidden files in the working copy: listing them, and changing them. Their paths come from a browser, so a
 * change is checked as a whole before any file is touched, and nothing is written or removed outside the Case's folder.
 */
import { chmod, lstat, mkdir, readdir, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { startingFilesFolder } from "./benchmarks.js";
import type { TreeFile, WorkspaceGit } from "./workspace-git.js";

/** Starting Files to write (new ones, or in place of those there) and to remove, by path inside a Trial repository. */
export const StartingFileChangesSchema = z.strictObject({
  write: z.array(z.strictObject({ path: z.string(), content: z.base64() })).default([]),
  remove: z.array(z.string()).default([]),
});

export type StartingFileChanges = z.input<typeof StartingFileChangesSchema>;

/** A change to a Case's Starting Files that has been checked and not yet made. */
export interface PlannedStartingFiles {
  /** The Case's Starting Files once it is made. */
  after: string[];
  /** Why it can't be made; `apply` is not to be called while there is any. */
  problems: string[];
  apply(): Promise<void>;
}

/** The files under a folder, by path inside it. A symbolic link is one file, and is never followed. */
export async function filesUnder(root: string): Promise<string[]> {
  const walk = async (inside: string): Promise<string[]> => {
    const found = await readdir(join(root, inside), { withFileTypes: true }).catch(() => []);
    const paths = await Promise.all(
      found.map((e) => {
        const path = inside ? `${inside}/${e.name}` : e.name;
        return e.isDirectory() ? walk(path) : [path];
      }),
    );
    return paths.flat();
  };
  return (await walk("")).sort();
}

const CONTROL = /\p{Cc}/u;

/** Why a path can't name one of a Case's files: a Starting File or a hidden file. */
function pathProblem(path: string, noun: string): string | undefined {
  const parts = path.split("/");
  const outside = /^([A-Za-z]:|\/)/.test(path) || path.includes("\\") || CONTROL.test(path);
  if (outside || parts.some((p) => p === "" || p === "." || p === ".."))
    return `"${path}" can't name a ${noun}: give a path inside the Trial repository, such as src/index.js`;
  if (parts.some((p) => p.toLowerCase() === ".git"))
    return `"${path}" can't name a ${noun}: git can't commit what is in a .git folder`;
}

const isLink = (path: string) =>
  lstat(path).then(
    (s) => s.isSymbolicLink(),
    () => false,
  );

/** The folders that lead from the Benchmark's folder to `path` and are symbolic links, which could lead anywhere. */
async function linkedFolders(benchmarkFolder: string, path: string): Promise<string[]> {
  const parts = path.split("/").slice(0, -1);
  const folders = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  const linked = await Promise.all(folders.map((f) => isLink(join(benchmarkFolder, f))));
  return folders.filter((_, i) => linked[i]);
}

/** Removes the folders under `dir` that hold no file, and `dir` itself if that leaves it none. */
async function prune(dir: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => []))
    if (e.isDirectory()) await prune(join(dir, e.name));
  await rmdir(dir).catch(() => {});
}

const SYMLINK = "120000";
const EXECUTABLE = "100755";
/** How many files are read from git at once. */
const AT_ONCE = 16;

/**
 * Files of a commit, to be copied into the folder of a new Case byte for byte, with their executable bits and links.
 * A copy that fails leaves no folder.
 */
export function planStartingFilesCopy(
  benchmarkFolder: string,
  caseId: string,
  git: WorkspaceGit,
  files: TreeFile[],
): PlannedStartingFiles {
  const root = join(benchmarkFolder, startingFilesFolder(caseId));
  const copy = async ({ mode, id, path }: TreeFile) => {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    const content = await git.blobBytes(id);
    if (mode === SYMLINK) return symlink(content.toString("utf8"), target);
    await writeFile(target, content);
    if (mode === EXECUTABLE) await chmod(target, 0o755);
  };
  const copyAll = async (some: TreeFile[]) => {
    for (let i = 0; i < some.length; i += AT_ONCE) await Promise.all(some.slice(i, i + AT_ONCE).map(copy));
  };
  return {
    after: files.map((f) => f.path).sort(),
    // git refuses these on checkout; a commit made to get past that must not get past this.
    problems: files.flatMap((f) => pathInTreeProblem(f.path) ?? []),
    async apply() {
      try {
        await copyAll(files.filter((f) => f.mode !== SYMLINK));
        // Last, so that no file is written through one.
        await copyAll(files.filter((f) => f.mode === SYMLINK));
      } catch (e) {
        await rm(root, { recursive: true, force: true });
        throw e;
      }
    },
  };
}

const pathInTreeProblem = (path: string) =>
  path.split("/").some((p) => p === "" || p === "." || p === ".." || p.toLowerCase() === ".git")
    ? [`the commit holds "${path}", which can't be copied`]
    : undefined;

export const planStartingFiles = (
  benchmarkFolder: string,
  caseId: string,
  changes: z.output<typeof StartingFileChangesSchema>,
) => planCaseFiles(benchmarkFolder, startingFilesFolder(caseId), "Starting File", changes);

/** The folder of a Case's hidden files, inside its Benchmark. */
export const hiddenFilesFolder = (caseId: string) => `cases/${caseId}`;

export const planHiddenFiles = (
  benchmarkFolder: string,
  caseId: string,
  changes: z.output<typeof StartingFileChangesSchema>,
) => planCaseFiles(benchmarkFolder, hiddenFilesFolder(caseId), "hidden file", changes);

/**
 * A change to the files of one of a Case's folders, by path inside the Trial repository: its Starting Files, or its
 * hidden files. `noun` names one of them in what refuses it.
 */
async function planCaseFiles(
  benchmarkFolder: string,
  folder: string,
  noun: string,
  { write, remove }: z.output<typeof StartingFileChangesSchema>,
): Promise<PlannedStartingFiles> {
  const root = join(benchmarkFolder, folder);
  const existing = await filesUnder(root);
  const after = new Set(existing);
  const problems: string[] = [];

  for (const path of remove) if (!after.delete(path)) problems.push(`there is no ${noun} "${path}" to remove`);
  for (const { path } of write) {
    const problem = pathProblem(path, noun);
    if (problem) problems.push(problem);
    else after.add(path);
  }
  for (const path of after) {
    const parts = path.split("/");
    const file = parts.map((_, i) => parts.slice(0, i).join("/")).find((above) => after.has(above));
    if (file) problems.push(`"${file}" is a ${noun}, so "${path}" can't be one under it`);
  }
  if (problems.length === 0) {
    const removed = new Set(remove.map((path) => `${folder}/${path}`));
    for (const path of [...remove, ...write.map((w) => w.path)]) {
      // A link that goes first is no longer in the way.
      const link = (await linkedFolders(benchmarkFolder, `${folder}/${path}`)).find((f) => !removed.has(f));
      if (link) problems.push(`"${path}" is behind the symbolic link ${link}: remove that first`);
    }
  }

  return {
    after: [...after].sort(),
    problems: [...new Set(problems)],
    async apply() {
      for (const path of remove) await rm(join(root, path), { force: true });
      if (remove.length > 0) await prune(root);
      for (const { path, content } of write) {
        const target = join(root, path);
        await mkdir(dirname(target), { recursive: true });
        // Writing through a link would write what it points to.
        if (await isLink(target)) await rm(target);
        await writeFile(target, Buffer.from(content, "base64"));
      }
    },
  };
}
