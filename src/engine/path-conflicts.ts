/**
 * What Parallel Paths changed in ways that don't go together (ADR 0025): how Telemachus settles it for the merge, what
 * the Joining Step is told, and whether it left a conflict marker behind.
 */
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { isNested, type FileVersion, type RunWorktree, type UnmergedFile, type WorktreeGit } from "./worktree-git.js";

export interface PathConflict {
  /** The file, relative to the Run's worktree. */
  path: string;
  /** The conflict markers in it, each line as the merge wrote it. Empty when it has none: then `note` says what happened. */
  markers: string[];
  note?: string;
  /** Set when a path's nested repository was kept beside the one at `path`: whose it is, and in which folder. */
  aside?: { from: string; at: string };
}

/** The two sides of a merge: the commit each is at, and the first Steps of the paths whose work it holds. */
export interface Side {
  commit: string;
  label: string;
}

/** Lines of a file, byte for byte, without what ends them. */
const linesOf = (text: string) => text.split("\n").map((line) => line.replace(/\r$/, ""));

/** Between the two versions of a conflict there is a line of nothing else. */
const DIVIDER = /^={7,}$/;

/**
 * Merges `theirs` into `ours`, as a tree. A file with markers keeps them, labelled with the paths instead of git's
 * commit ids. In any other conflict there is nothing to mark, so `ours`, the Run's version, is kept. What is at
 * `leaveOut` is in neither, and not in the tree.
 */
export async function mergeSides(
  git: WorktreeGit,
  wt: RunWorktree,
  ours: Side,
  theirs: Side,
  leaveOut: readonly string[] = [],
): Promise<{ tree: string; conflicts: PathConflict[] }> {
  const ourCommit = await git.commitWithout(ours.commit, leaveOut);
  const theirCommit = await git.commitWithout(theirs.commit, leaveOut);
  const { tree, unmerged } = await git.merge(wt, ourCommit, theirCommit);
  if (unmerged.length === 0) return { tree, conflicts: [] };
  const conflicts: PathConflict[] = [];
  const changes: { path: string; file?: FileVersion }[] = [];
  // Read as Latin-1, so that every byte comes back as it was.
  const text = async (file: FileVersion | undefined) =>
    file && !isNested(file) ? (await git.blobBytes(file.id)).toString("latin1") : "";
  const marks = new RegExp(`^([<>|]{7,}) (${ourCommit}|${theirCommit})(?=:|\r?$)`, "gm");
  for (const file of unmerged) {
    const merged = await git.versionIn(wt, tree, file.path);
    const marked = await text(merged);
    const labelled = marked.replace(marks, (_, mark: string, commit: string) => {
      return `${mark} ${Buffer.from(commit === ourCommit ? ours.label : theirs.label).toString("latin1")}`;
    });
    if (merged && labelled !== marked) {
      // A line of equals signs that a side had already is that side's own, such as an underlined heading.
      const had = new Set([await text(file.ours), await text(file.theirs)].flatMap(linesOf));
      const lines = linesOf(labelled);
      const before = linesOf(marked);
      const markers = lines.filter((line, i) => line !== before[i] || (DIVIDER.test(line) && !had.has(line)));
      const id = await git.keepBlob(Buffer.from(labelled, "latin1"));
      changes.push({ path: file.path, file: { mode: merged.mode, id } });
      conflicts.push({ path: file.path, markers: [...new Set(markers)] });
      continue;
    }
    changes.push({ path: file.path, ...(file.ours ? { file: file.ours } : {}) });
    const note = noteOf(file, ours, theirs);
    if (note) conflicts.push({ path: file.path, markers: [], note });
  }
  return { tree: await git.changedTree(tree, changes), conflicts };
}

function noteOf({ path, ...file }: UnmergedFile, ours: Side, theirs: Side): string | undefined {
  const other = isNested(file.theirs)
    ? `The other version is at commit ${file.theirs!.id}.`
    : `The other version is in git: \`git show ${theirs.commit}:"${path}"\`.`;
  if (file.ours && file.theirs)
    return `changed in "${ours.label}" and in "${theirs.label}". The version of "${ours.label}" is kept. ${other}`;
  if (file.ours) return `changed in "${ours.label}", and deleted or renamed in "${theirs.label}". It is kept.`;
  if (file.theirs)
    return `deleted or renamed in "${ours.label}", and changed in "${theirs.label}". It is left out. ${other}`;
  // The old name of a file that each side gave another: the new names are conflicts of their own.
  return undefined;
}

/** What the Joining Step is told about its paths' conflicts, or undefined when there are none. */
export function conflictsText(conflicts: readonly PathConflict[]): string | undefined {
  if (conflicts.length === 0) return undefined;
  const marked = [...new Set(conflicts.filter((c) => c.markers.length > 0).map((c) => c.path))];
  const unmarked = conflicts.filter((c) => c.note);
  return [
    "# Conflicts\nParallel Paths worked on copies of the files, and their changes were brought together. They conflict in the files below. Settle each conflict, so that the files hold what every path was meant to change. The paths are named by their first Step.",
    marked.length > 0 &&
      `These files hold conflict markers (\`<<<<<<<\`, \`=======\`, \`>>>>>>>\`). Your Output is not accepted while one is left:\n${marked.map((path) => `- ${path}`).join("\n")}`,
    unmarked.length > 0 &&
      `These have no markers:\n${unmarked.map(({ path, note }) => `- ${path}: ${note}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Where a conflict marker is left in the worktree, in words. A file that a link has put outside it is not looked at. */
export async function markersLeft(dir: string, conflicts: readonly PathConflict[]): Promise<string[]> {
  const left: string[] = [];
  const marked = new Set(conflicts.filter((c) => c.markers.length > 0).map((c) => c.path));
  if (marked.size === 0) return left;
  const root = await realpath(dir);
  for (const path of marked) {
    if (!(await lstat(join(dir, path)).catch(() => undefined))?.isFile()) continue;
    const file = await realpath(join(dir, path)).catch(() => undefined);
    if (!file?.startsWith(root + sep)) continue;
    const markers = new Set(conflicts.filter((c) => c.path === path).flatMap((c) => c.markers));
    const lines = linesOf(await readFile(file, "latin1")).flatMap((line, i) => (markers.has(line) ? [i + 1] : []));
    if (lines.length > 0)
      left.push(`${path} still has a conflict marker on line${lines.length > 1 ? "s" : ""} ${lines.join(", ")}`);
  }
  return left;
}
