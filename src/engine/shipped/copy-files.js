/**
 * Copies files for a Parallel Path (ADR 0025). In JavaScript and with nothing but Node's own modules, because a Trial's
 * are copied by a process inside its Trial Confinement (ADR 0017), which is given this text to run and can read nothing
 * else of Telemachus's.
 */
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, readdir, readlink, realpath, symlink, utimes } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/** How many files are copied at once. */
const COPIES = 32;

/** @param {string} path */
const kindOf = (path) => lstat(path).catch(() => undefined);

/**
 * Copies files and folders, as clones where the file system can make them. Left out are what Telemachus keeps for itself,
 * worktrees of git's, which would share their state with the copy, and what is not a file, such as a socket. A link is
 * copied as a link; one that leads into any `from` by its full path leads to the same place in that one's `to`.
 *
 * @param {object} what
 * @param {{ from: string, to: string, paths: readonly string[] }[]} what.copies `paths` are relative to both.
 * @param {readonly string[]} [what.folders] Folders to make, by their full path.
 * @param {boolean} [what.repositories] Copy only what is a git repository, and only where an empty folder is waiting.
 * @param {AbortSignal} [signal]
 */
export async function copyFiles({ copies, folders = [], repositories = false }, signal) {
  for (const folder of folders) await mkdir(folder, { recursive: true });
  // A path may lead through a link, and a program names a file by the path behind it.
  const roots = [];
  for (const { from, to } of copies)
    roots.push({ root: from, to }, { root: await realpath(from).catch(() => from), to });

  let free = COPIES;
  /** @type {(() => void)[]} */
  const waiting = [];
  /** @param {() => Promise<void>} copy */
  const inTurn = async (copy) => {
    if (free > 0) free--;
    else await new Promise((resolve) => waiting.push(() => resolve(undefined)));
    try {
      await copy();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };

  /** @param {string} source @param {string} target @returns {Promise<void>} */
  const copy = async (source, target) => {
    signal?.throwIfAborted();
    if (basename(source) === ".telemachus") return;
    const found = await kindOf(source);
    // Gone since it was listed: a temporary file of something still running.
    if (!found) return;
    if (found.isSymbolicLink()) {
      const leads = await readlink(source);
      const into = isAbsolute(leads) && roots.find(({ root }) => leads === root || leads.startsWith(root + sep));
      await symlink(into ? join(into.to, relative(into.root, leads)) : leads, target);
      return;
    }
    const mode = found.mode & 0o7777;
    if (found.isDirectory()) {
      const names = await readdir(source);
      if (names.includes(".git") && !(await kindOf(join(source, ".git")))?.isDirectory()) return;
      // Written into before it gets its own mode, which may forbid that.
      await mkdir(target, { recursive: true, mode: mode | 0o700 });
      const copied = await Promise.allSettled(names.map((name) => copy(join(source, name), join(target, name))));
      const failed = copied.find((c) => c.status === "rejected");
      if (failed) throw failed.reason;
      await chmod(target, mode);
    } else if (found.isFile())
      await inTurn(async () => {
        await copyFile(source, target, constants.COPYFILE_FICLONE);
        // Tools that build only what is out of date go by the times.
        await utimes(target, found.atime, found.mtime);
      });
  };

  for (const { from, to, paths } of copies)
    for (const path of paths) {
      if (path.split("/").includes(".telemachus")) continue;
      const [source, target] = [join(from, path), join(to, path)];
      if (repositories) {
        const isRepository = (await kindOf(join(source, ".git")))?.isDirectory();
        const empty = (await readdir(target).catch(() => undefined))?.length === 0;
        if (!isRepository || !empty) continue;
      }
      await mkdir(dirname(target), { recursive: true });
      await copy(source, target);
    }
}
