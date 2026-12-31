/**
 * Copies and compares files for a Parallel Path (ADR 0025). In JavaScript and with nothing but Node's own modules,
 * because a Trial's are handled by a process inside its Trial Confinement (ADR 0017), which is given this text to run and
 * can read nothing else of Telemachus's.
 */
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** How many files are copied at once. */
const COPIES = 32;

/** @param {string} path */
const kindOf = (path) => lstat(path).catch(() => undefined);
/** @param {string} path @param {string} folder */
const isInside = (path, folder) => path === folder || path.startsWith(folder + sep);
/** A folder by the path given and, as that may lead through a link, by the one behind it. @param {string} dir */
const namesOf = async (dir) => [dir, await realpath(dir).catch(() => dir)];

/** Of a repository's configuration, where its files are: only right where the repository is. */
const WHERE_FILES_ARE = /^\s*worktree\s*=.*\n?/gim;

/**
 * Where a `.git` file says the repository is, and whether that is a worktree of another repository's.
 *
 * @param {string} file
 */
async function repositoryOf(file) {
  const [, leads] = /^gitdir: (.+)/.exec(await readFile(file, "utf8")) ?? [];
  if (!leads) return undefined;
  const dir = resolve(dirname(file), leads.trim());
  if (!(await kindOf(dir))?.isDirectory()) return undefined;
  return { dir, isWorktree: !!(await kindOf(join(dir, "commondir"))) };
}

/**
 * What copies a file or a folder, as clones where the file system can make them. A link is copied as a link; one that
 * leads into any `from` by its full path leads to the same place in that one's `to`. What is not a file, such as a socket,
 * is left out.
 *
 * Of what git ignores, what Telemachus keeps for itself is left out too, and worktrees of git's, which would share their
 * state with the copy. A `nested` repository is copied whole: a submodule keeps its repository elsewhere, and its copy has
 * it as a `.git` folder of its own; of a worktree the files alone are copied.
 *
 * @param {readonly { from: string, to: string }[]} copies
 * @param {{ nested?: boolean, signal?: AbortSignal | undefined }} how
 */
async function copier(copies, { nested = false, signal }) {
  const roots = [];
  for (const { from, to } of copies) for (const root of await namesOf(from)) roots.push({ root, to });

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

  /** @param {string} source @param {string} target @param {string} [whole] The nested repository it is in. @returns {Promise<void>} */
  const copy = async (source, target, whole = nested ? source : undefined) => {
    signal?.throwIfAborted();
    if (!whole && basename(source) === ".telemachus") return;
    const found = await kindOf(source);
    // Gone since it was listed: a temporary file of something still running.
    if (!found) return;
    if (found.isSymbolicLink()) {
      const leads = await readlink(source);
      const into = isAbsolute(leads) && roots.find(({ root }) => isInside(leads, root));
      await symlink(into ? join(into.to, relative(into.root, leads)) : leads, target);
      return;
    }
    const mode = found.mode & 0o7777;
    if (found.isDirectory()) {
      const names = await readdir(source);
      if (!whole && names.includes(".git") && !(await kindOf(join(source, ".git")))?.isDirectory()) return;
      // Written into before it gets its own mode, which may forbid that.
      await mkdir(target, { recursive: true, mode: mode | 0o700 });
      const copied = await Promise.allSettled(names.map((name) => copy(join(source, name), join(target, name), whole)));
      const failed = copied.find((c) => c.status === "rejected");
      if (failed) throw failed.reason;
      await chmod(target, mode);
    } else if (found.isFile()) {
      const repository = whole && basename(source) === ".git" ? await repositoryOf(source) : undefined;
      if (repository?.isWorktree) return;
      if (repository && whole && !isInside(repository.dir, whole)) {
        await copy(repository.dir, target, repository.dir);
        const config = join(target, "config");
        await writeFile(config, (await readFile(config, "utf8")).replace(WHERE_FILES_ARE, ""));
        return;
      }
      await inTurn(async () => {
        await copyFile(source, target, constants.COPYFILE_FICLONE);
        // Tools that build only what is out of date go by the times.
        await utimes(target, found.atime, found.mtime);
      });
    }
  };
  return copy;
}

/**
 * Copies files and folders git ignores.
 *
 * @param {object} what
 * @param {{ from: string, to: string, paths: readonly string[] }[]} what.copies `paths` are relative to both.
 * @param {readonly string[]} [what.folders] Folders to make, by their full path.
 * @param {AbortSignal} [signal]
 */
export async function copyFiles({ copies, folders = [] }, signal) {
  for (const folder of folders) await mkdir(folder, { recursive: true });
  const copy = await copier(copies, { signal });
  for (const { from, to, paths } of copies)
    for (const path of paths) {
      if (path.split("/").includes(".telemachus")) continue;
      await mkdir(dirname(join(to, path)), { recursive: true });
      await copy(join(from, path), join(to, path));
    }
}

/** Makes the folders in here writable, so that what they hold can be removed. @param {string} path @returns {Promise<void>} */
async function openUp(path) {
  const found = await kindOf(path);
  if (!found?.isDirectory()) return;
  await chmod(path, (found.mode & 0o7777) | 0o700);
  for (const name of await readdir(path)) await openUp(join(path, name));
}

/**
 * Puts nested repositories of one worktree in place of what another has there.
 *
 * @param {object} what
 * @param {string} what.from
 * @param {string} what.to
 * @param {readonly { path?: string, as: string }[]} what.folders `path` is relative to `from`, and `as` to `to`. Without a
 * `path`, what is there is only removed.
 */
export async function placeNested({ from, to, folders }) {
  const copy = await copier([{ from, to }], { nested: true });
  for (const { path, as } of folders) {
    const target = join(to, as);
    await openUp(target);
    await rm(target, { recursive: true, force: true });
    if (path === undefined) continue;
    await mkdir(dirname(target), { recursive: true });
    await copy(join(from, path), target);
  }
}

/** What a repository's own folder has that is told apart from the rest, or that says nothing of the work done in it. */
const APART = new Set(["HEAD", "config", "refs", "packed-refs"]);
const NO_WORK =
  /^(index|objects|logs|modules|worktrees|commondir|gitdir|gc\.(log|pid)|(FETCH|ORIG)_HEAD|COMMIT_EDITMSG|AUTO_MERGE|.*\.lock)$/;

/**
 * By nested repository, what tells whether anything in it was changed: its files, and the commit that each branch, tag and
 * stash is at. Empty when there is nothing. What git notes for itself, such as when it last looked at a file, is left out,
 * and with it what is staged and no longer in a file.
 *
 * @param {object} what
 * @param {string} what.root
 * @param {readonly string[]} what.paths Relative to `root`.
 * @returns {Promise<Record<string, string>>}
 */
export async function fingerprints({ root, paths }) {
  const roots = await namesOf(root);
  /** @type {string[][]} */
  let lines = [];

  /** @param {string} dir @param {string} at */
  const repository = async (dir, at) => {
    const text = (/** @type {string} */ name) => readFile(join(dir, name), "utf8").catch(() => "");
    /** @type {Map<string, string>} */
    const refs = new Map();
    for (const [, id, name] of (await text("packed-refs")).matchAll(/^([0-9a-f]+) (\S+)$/gm)) refs.set(name, id);
    /** @param {string} folder */
    const loose = async (folder) => {
      for (const entry of await readdir(join(dir, folder), { withFileTypes: true }).catch(() => [])) {
        const name = `${folder}/${entry.name}`;
        if (entry.isDirectory()) await loose(name);
        else refs.set(name, (await text(name)).trim());
      }
    };
    await loose("refs");
    lines.push([at, await text("HEAD"), (await text("config")).replace(WHERE_FILES_ARE, "")]);
    for (const ref of [...refs].sort()) lines.push([at, ...ref]);
    for (const name of (await readdir(dir)).sort())
      if (!APART.has(name) && !NO_WORK.test(name)) await look(join(dir, name), `${at}/${name}`);
  };

  /** @param {string} path @param {string} at @returns {Promise<void>} */
  const look = async (path, at) => {
    const found = await kindOf(path);
    if (found?.isSymbolicLink()) {
      const leads = await readlink(path);
      const into = isAbsolute(leads) && roots.find((dir) => isInside(leads, dir));
      lines.push([at, "link", into ? relative(into, leads) : leads]);
    } else if (found?.isDirectory()) {
      if (basename(path) === ".git") return repository(path, at);
      for (const name of (await readdir(path)).sort()) await look(join(path, name), `${at}/${name}`);
    } else if (found?.isFile()) {
      const elsewhere = basename(path) === ".git" ? await repositoryOf(path) : undefined;
      // Which commit a worktree is at is told by the repository it belongs to.
      if (elsewhere?.isWorktree) return;
      if (elsewhere) return repository(elsewhere.dir, at);
      const hash = createHash("sha256");
      for await (const part of createReadStream(path)) hash.update(part);
      lines.push([at, String((found.mode & 0o100) !== 0), hash.digest("hex")]);
    }
  };

  /** @type {Record<string, string>} */
  const found = Object.create(null);
  for (const path of paths) {
    lines = [];
    await look(join(root, path), "");
    found[path] = lines.length === 0 ? "" : createHash("sha256").update(JSON.stringify(lines)).digest("hex");
  }
  return found;
}
