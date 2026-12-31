import { constants } from "node:fs";
import { open, readlink, realpath } from "node:fs/promises";
import { join, sep } from "node:path";

/** macOS's `O_NOFOLLOW_ANY`, which Node doesn't name: opening fails when any part of the path is a link. */
const NO_LINKS = process.platform === "darwin" ? 0x20000000 : (constants.O_NOFOLLOW ?? 0);

/**
 * The text of a file in `root`, which something still running may change: a Trial's repository. Throws when the path
 * leads out of it. The file that is checked is the one that is read, whatever is made a link meanwhile: it is opened by
 * its real path, without following a link again, and on Linux the system is asked where the open file is.
 */
export async function readWithin(root: string, path: string): Promise<string> {
  const base = await realpath(root);
  const real = await realpath(join(base, path));
  // Not made to wait by a pipe put in its place.
  const file = await open(real, constants.O_RDONLY | NO_LINKS | (constants.O_NONBLOCK ?? 0));
  try {
    const at = process.platform === "linux" ? await readlink(`/proc/self/fd/${file.fd}`) : real;
    if (!at.startsWith(base + sep)) throw new Error(`"${path}" leads outside ${root}`);
    if (!(await file.stat()).isFile()) throw new Error(`"${path}" is not a file`);
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}
