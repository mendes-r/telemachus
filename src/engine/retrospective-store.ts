import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { isFileId, saveJson } from "./json-files.js";
import type { Retrospective } from "./retrospective-report.js";

/** Not under the Runs' own folder: every JSON file there is read as a Run. */
export const RETROSPECTIVES_DIR = ".telemachus/retrospectives";

/** The Retrospectives of each Run: a folder per Run with one JSON file per report, on this machine only. */
export class RetrospectiveStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, RETROSPECTIVES_DIR);
  }

  async save(report: Retrospective): Promise<void> {
    if (!isFileId(report.runId) || !isFileId(report.id)) throw new Error("Not the id of a Run and a Retrospective");
    await saveJson(this.dir, join(this.dir, report.runId, `${report.id}.json`), report);
  }

  /** A Run's reports, newest first. */
  async list(runId: string): Promise<Retrospective[]> {
    if (!isFileId(runId)) return [];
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
    if (!isFileId(runId) || !isFileId(id)) return false;
    try {
      await rm(join(this.dir, runId, `${id}.json`));
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }

  async deleteAll(runId: string): Promise<void> {
    if (isFileId(runId)) await rm(join(this.dir, runId), { recursive: true, force: true });
  }
}
