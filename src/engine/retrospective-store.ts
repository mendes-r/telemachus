import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Retrospective } from "./retrospective-report.js";

/** Not under the Runs' own folder: every JSON file there is read as a Run. */
export const RETROSPECTIVES_DIR = ".telemachus/retrospectives";

const isId = (id: string) => /^[\w-]+$/.test(id);

/** The Retrospectives of each Run: a folder per Run with one JSON file per report, on this machine only. */
export class RetrospectiveStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, RETROSPECTIVES_DIR);
  }

  async save(report: Retrospective): Promise<void> {
    if (!isId(report.runId) || !isId(report.id)) throw new Error("Not the id of a Run and a Retrospective");
    const folder = join(this.dir, report.runId);
    await mkdir(folder, { recursive: true });
    await writeFile(join(this.dir, ".gitignore"), "*\n");
    const file = join(folder, `${report.id}.json`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(report, null, 2));
    await rename(tmp, file);
  }

  /** A Run's reports, newest first. */
  async list(runId: string): Promise<Retrospective[]> {
    if (!isId(runId)) return [];
    const folder = join(this.dir, runId);
    const names = (await readdir(folder).catch(() => [])).filter((n) => n.endsWith(".json"));
    const reports = await Promise.all(
      names.map(async (name) => {
        try {
          return [JSON.parse(await readFile(join(folder, name), "utf8")) as Retrospective];
        } catch {
          return []; // deleted since, or not a report
        }
      }),
    );
    return reports.flat().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /** Deletes one report. False when there is no such report. */
  async delete(runId: string, id: string): Promise<boolean> {
    if (!isId(runId) || !isId(id)) return false;
    try {
      await rm(join(this.dir, runId, `${id}.json`));
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }

  async deleteAll(runId: string): Promise<void> {
    if (isId(runId)) await rm(join(this.dir, runId), { recursive: true, force: true });
  }
}
