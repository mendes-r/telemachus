/** The files that differ between two trees, read from git's own copies of them, so that no link is followed. */

/** A file that was added, changed or deleted. */
export interface ChangedFile {
  path: string;
  status: "added" | "changed" | "deleted";
  /** Its size in bytes and, unless it is too large to read, what it holds now: a symbolic link's is its target. */
  size: number;
  content?: Buffer;
  link?: true;
}

const LARGEST_READ = 1_000_000;
const SYMLINK = "120000";
const SUBMODULE = "160000";

/**
 * `compared` is what `git diff` is told to compare. `git` runs git in the repository that holds it: a Trial repository
 * is only ever read with git held to it.
 */
export async function changedFiles(
  git: (...args: string[]) => Promise<Buffer>,
  ...compared: string[]
): Promise<ChangedFile[]> {
  const text = async (...args: string[]) => (await git(...args)).toString("utf8");
  const raw = (await text("diff", "--raw", "-z", "--no-renames", "--abbrev=64", ...compared)).split("\0");
  const changes: ChangedFile[] = [];
  // Pairs of ":<old mode> <new mode> <old id> <new id> <status>" and a path.
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , id, letter] = raw[i]!.split(" ");
    const path = raw[i + 1]!;
    if (letter === "D" || mode === SUBMODULE) {
      changes.push({ path, status: letter === "D" ? "deleted" : "changed", size: 0 });
      continue;
    }
    const size = Number(await text("cat-file", "-s", id!));
    changes.push({
      path,
      status: letter === "A" ? "added" : "changed",
      size,
      ...(size > LARGEST_READ ? {} : { content: await git("cat-file", "blob", id!) }),
      ...(mode === SYMLINK ? { link: true as const } : {}),
    });
  }
  return changes;
}
