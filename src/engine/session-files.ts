import type { SessionFsConfig, SessionFsProvider } from "@github/copilot-sdk";

/** Where the runtime puts a session's files, in a file system that exists only here. */
export const SESSION_FILES: SessionFsConfig = {
  initialCwd: "/workspace",
  sessionStatePath: "/session-state",
  conventions: "posix",
};

const missing = (path: string) => Object.assign(new Error(`No such file: ${path}`), { code: "ENOENT" });

/**
 * The files of one Copilot session, held in memory. The runtime writes every message of a session to its files as it
 * goes, images included and whether or not the session is kept, so these must not be on disk (ADR 0007).
 */
function inMemory(cwd: string): SessionFsProvider {
  /** Kept in the pieces they were written in: the runtime appends to one file all the time. */
  const files = new Map<string, { pieces: Buffer[]; changed: string }>();
  /** The Step's folder is there but empty: the runtime looks for it, and the Step's own tools read the real one. */
  const folders = new Set([cwd]);
  const now = () => new Date().toISOString();
  const read = (path: string) => {
    const file = files.get(path);
    if (!file) throw missing(path);
    return Buffer.concat(file.pieces);
  };
  const within = (folder: string) => (folder.endsWith("/") ? folder : `${folder}/`);
  const inside = (folder: string) => (path: string) => path.startsWith(within(folder));
  const isFolder = (path: string) => folders.has(path) || [...files.keys(), ...folders].some(inside(path));
  const entries = (folder: string) => {
    if (!isFolder(folder)) throw missing(folder);
    const start = within(folder);
    const held = [...files.keys(), ...folders].filter(inside(folder));
    const names = new Set(held.map((path) => path.slice(start.length).split("/")[0]!));
    return [...names].map((name) => ({
      name,
      type: files.has(start + name) ? ("file" as const) : ("directory" as const),
    }));
  };
  return {
    readFile: async (path) => read(path).toString("utf8"),
    writeFile: async (path, content) => void files.set(path, { pieces: [Buffer.from(content)], changed: now() }),
    async appendFile(path, content) {
      const file = files.get(path) ?? { pieces: [], changed: "" };
      file.pieces.push(Buffer.from(content));
      file.changed = now();
      files.set(path, file);
    },
    exists: async (path) => files.has(path) || isFolder(path),
    async stat(path) {
      const file = files.get(path);
      if (!file && !isFolder(path)) throw missing(path);
      const changed = file?.changed ?? now();
      return {
        isFile: !!file,
        isDirectory: !file,
        size: file?.pieces.reduce((n, piece) => n + piece.length, 0) ?? 0,
        mtime: changed,
        birthtime: changed,
      };
    },
    mkdir: async (path) => void folders.add(path),
    readdir: async (path) => entries(path).map(({ name }) => name),
    readdirWithTypes: async (path) => entries(path),
    async rm(path, _recursive, force) {
      if (!files.has(path) && !isFolder(path)) {
        if (force) return;
        throw missing(path);
      }
      for (const held of [files, folders])
        for (const each of [...held.keys()]) if (each === path || inside(path)(each)) held.delete(each);
    },
    async rename(from, to) {
      if (!files.has(from) && !isFolder(from)) throw missing(from);
      for (const [path, file] of [...files])
        if (path === from || inside(from)(path)) {
          files.delete(path);
          files.set(to + path.slice(from.length), file);
        }
      for (const path of [...folders])
        if (path === from || inside(from)(path)) {
          folders.delete(path);
          folders.add(to + path.slice(from.length));
        }
    },
  };
}

/** The files of the sessions of one runtime, by session id: a kept session finds its own again when it is resumed. */
export function sessionFiles() {
  const sessions = new Map<string, SessionFsProvider>();
  return {
    of(sessionId: string, cwd: string): SessionFsProvider {
      const files = sessions.get(sessionId) ?? inMemory(cwd);
      sessions.set(sessionId, files);
      return files;
    },
    /** Lets go of a session that nothing will continue. */
    drop: (sessionId: string) => void sessions.delete(sessionId),
  };
}
