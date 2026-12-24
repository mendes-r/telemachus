/** How Telemachus keeps its own records in the Workspace: JSON files named by an id, in a folder git ignores. */
import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Whether an id can name a file: it leads to no other folder. */
export const isFileId = (id: string): boolean => /^[\w-]+$/.test(id);

/**
 * Writes `value` to `file`, which is in the folder `root` or a folder of it, so that whoever reads it finds the earlier
 * content or the new one, never a part. `root` gets a `.gitignore` that keeps all of it out of git.
 */
export async function saveJson(root: string, file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(join(root, ".gitignore"), "*\n");
  // Unique temp name: concurrent saves of one record must not clobber each other's temp file.
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file);
}
