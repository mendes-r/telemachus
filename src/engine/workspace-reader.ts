/**
 * Reads the Workspace's files for a Retrospective's model: never writes, never leaves the Workspace, and refuses every
 * file and folder whose name starts with `.env`, git's own files and what Telemachus keeps of Runs. A Step's file tools (file-tools.ts) are not used: they work
 * in a worktree, where a link is followed anywhere inside it, so a link to `.env` would be read. Here what counts is
 * where a path really leads, and the names as they are on disk.
 */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { Page, partOf, whole } from "./text.js";

class Refusal extends Error {}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_HITS = 200;
const MAX_LINE = 300;
const MAX_SEARCHED = 20_000;

const isSecret = (name: string) => /^\.env/i.test(name);

/** Why the model may not see a path, by its names; undefined when it may. */
function refusedPath(rel: string): string | undefined {
  const parts = rel.toLowerCase().split("/");
  if (parts.some(isSecret)) return "a name that starts with `.env` is that of a file with secrets";
  if (parts.includes(".git")) return "it is git's own";
  // Of what Telemachus keeps, only what the Designer writes: the rest is other Runs' records, worktrees and reports.
  const kept = parts.indexOf(".telemachus");
  const inside = parts[kept + 1];
  if (kept >= 0 && inside !== undefined && inside !== "workflows" && inside !== "model-profiles.yaml")
    return "Telemachus keeps its own records there";
  return undefined;
}

export class WorkspaceReader {
  private secrets?: Promise<Set<string>>;

  constructor(private readonly dir: string) {}

  /** Where a path leads, following links, and its name relative to the Workspace; throws a Refusal if it may not be seen. */
  private async checked(path: string): Promise<{ abs: string; rel: string }> {
    const root = await realpath(this.dir);
    const asked = this.within(root, resolve(root, path), path);
    const askedFor = refusedPath(asked);
    if (askedFor) throw new Refusal(`"${path}" can't be read: ${askedFor}`);
    const abs = await realpath(resolve(root, path));
    const rel = this.within(root, abs, path);
    const leadsTo = refusedPath(rel);
    if (leadsTo) throw new Refusal(`"${path}" can't be read: ${leadsTo}`);
    // A file system that ignores case, or has short names, finds a file under a name the checks above don't know.
    let folder = root;
    for (const name of rel === "" ? [] : rel.split("/")) {
      if (!(await readdir(folder)).includes(name))
        throw new Refusal(`"${path}" is not the name of a file as it is written on disk`);
      folder = join(folder, name);
    }
    if (await this.isSecretFile(abs, root))
      throw new Refusal(`"${path}" can't be read: it is a \`.env\` file by another name`);
    return { abs, rel };
  }

  private within(root: string, abs: string, path: string): string {
    const rel = relative(root, abs);
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      throw new Refusal(`"${path}" is outside the Workspace`);
    return rel.split(sep).join("/");
  }

  /** Whether a file is a `.env` file under a second name: a hard link, which no path tells. */
  private async isSecretFile(abs: string, root: string): Promise<boolean> {
    const found = await stat(abs, { bigint: true });
    return found.isFile() && found.nlink > 1n && (await this.secretFiles(root)).has(`${found.dev}:${found.ino}`);
  }

  /** The `.env` files themselves, to know one by a hard link. Looked for once, and only when a file has several names. */
  private secretFiles(root: string): Promise<Set<string>> {
    return (this.secrets ??= (async () => {
      const found = new Set<string>();
      const look = async (folder: string): Promise<void> => {
        for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
          const abs = join(folder, entry.name);
          if (entry.isDirectory() && entry.name !== "node_modules" && entry.name !== ".git") await look(abs);
          else if (entry.isFile() && isSecret(entry.name)) {
            const { dev, ino } = await stat(abs, { bigint: true });
            found.add(`${dev}:${ino}`);
          }
        }
      };
      await look(root);
      return found;
    })());
  }

  /** A refusal or an error is an answer for the model, not a failure. */
  private async answered(answer: () => Promise<string>): Promise<string> {
    try {
      return await answer();
    } catch (e) {
      if (e instanceof Refusal) return `Refused: ${e.message}`;
      const { code } = e as NodeJS.ErrnoException;
      if (code === "ENOENT" || code === "ENOTDIR") return "Error: there is no such file or folder";
      return `Error: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  private async content(abs: string): Promise<string> {
    const { size } = await stat(abs);
    if (size > MAX_FILE_BYTES) throw new Error(`the file is too large to read: ${size} bytes`);
    const content = await readFile(abs);
    if (content.includes(0)) throw new Error(`the file is not text (${size} bytes)`);
    return content.toString("utf8");
  }

  /** The whole text of a file, or undefined when there is none the model may see. */
  async text(path: string): Promise<string | undefined> {
    try {
      return await this.content((await this.checked(path)).abs);
    } catch {
      return undefined;
    }
  }

  read(path: string, part: { offset?: number; limit?: number }): Promise<string> {
    return this.answered(async () => {
      const { abs, rel } = await this.checked(path);
      if (!(await stat(abs)).isFile()) throw new Error("it is not a file");
      return partOf(await this.content(abs), rel, part);
    });
  }

  /** A file or folder found in a folder that may be seen, and no link; undefined when it may not be seen itself. */
  private async entry(abs: string, rel: string): Promise<{ abs: string; rel: string } | undefined> {
    return refusedPath(rel) || (await this.isSecretFile(abs, await realpath(this.dir))) ? undefined : { abs, rel };
  }

  /** What a folder holds, one level deep, without what may not be read; from the entry `from` on. */
  list(path: string, { from }: { from?: number } = {}): Promise<string> {
    return this.answered(async () => {
      const { abs, rel } = await this.checked(path || ".");
      const entries = await readdir(abs, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      const page = new Page(MAX_ENTRIES);
      for (let i = whole(from, 0, 0, entries.length); i < entries.length; i++) {
        const entry = entries[i]!;
        const child = rel ? `${rel}/${entry.name}` : entry.name;
        // The folder's own entries are named as they are on disk: only a link has to be followed.
        const found = await (
          entry.isSymbolicLink() ? this.checked(child) : this.entry(join(abs, entry.name), child)
        ).catch(() => undefined);
        if (!found) continue;
        const folder = (await stat(found.abs)).isDirectory() ? "/" : "";
        const line = `${entry.name}${folder}${entry.isSymbolicLink() ? ` -> ${found.rel}` : ""}`;
        if (!page.add(line))
          return [...page.lines, `[There are more, of ${entries.length} in all: go on with from ${i}.]`].join("\n");
      }
      return page.lines.join("\n") || "Nothing to show.";
    });
  }

  /** The files under a folder that may be read. Links are not followed, and installed packages are left out. */
  private async *files(abs: string, rel: string): AsyncGenerator<{ abs: string; rel: string }> {
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() && !entry.isFile()) continue;
      const child = await this.entry(join(abs, entry.name), rel ? `${rel}/${entry.name}` : entry.name).catch(
        () => undefined,
      );
      if (!child) continue;
      if (entry.isFile()) yield child;
      else if (entry.name !== "node_modules") yield* this.files(child.abs, child.rel);
    }
  }

  /**
   * The lines that contain a text, whatever its case, from the match `from` on. Plain text: a regular expression could
   * keep the server busy.
   */
  search(text: string, { path, from }: { path?: string; from?: number }): Promise<string> {
    return this.answered(async () => {
      if (!text) throw new Error("give a text to search for");
      const wanted = text.toLowerCase();
      const where = await this.checked(path || ".");
      const all = (await stat(where.abs)).isFile() ? [where] : this.files(where.abs, where.rel);
      const page = new Page(MAX_HITS);
      const first = whole(from, 0, 0, Number.MAX_SAFE_INTEGER);
      let match = -1;
      let notAll = "";
      let searched = 0;
      for await (const { abs, rel } of all) {
        if (++searched > MAX_SEARCHED) {
          notAll = `[Only the first ${MAX_SEARCHED} files were searched: name a folder.]`;
          break;
        }
        const content = await this.content(abs).catch(() => undefined);
        if (content === undefined) continue;
        for (const [i, line] of content.split("\n").entries()) {
          const at = line.toLowerCase().indexOf(wanted);
          if (at < 0 || ++match < first) continue;
          const start = line.length > MAX_LINE ? Math.max(0, at - 50) : 0;
          if (!page.add(`${rel}:${i + 1}: ${line.slice(start, start + MAX_LINE)}`))
            return [
              ...page.lines,
              `[There are more matches: search a narrower folder or a longer text, or go on with from ${match}.]`,
            ].join("\n");
        }
      }
      return [...page.lines, ...(notAll ? [notAll] : [])].join("\n") || "No matches.";
    });
  }
}
