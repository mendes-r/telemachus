import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MeasurementRecord } from "./measurement-record.js";

/** Where the full record of each Measurement is kept, on this machine only. */
export const MEASUREMENTS_DIR = ".telemachus/measurements";

/** Measurement store: one JSON file per Measurement, git-ignored by a `.gitignore` inside its folder. */
export class MeasurementStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, MEASUREMENTS_DIR);
  }

  async save(record: MeasurementRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, ".gitignore"), "*\n");
    const file = join(this.dir, `${record.id}.json`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(record, null, 2));
    await rename(tmp, file);
  }

  async get(id: string): Promise<MeasurementRecord | undefined> {
    if (!/^[\w-]+$/.test(id)) return undefined;
    try {
      return JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as MeasurementRecord;
    } catch {
      return undefined;
    }
  }

  async delete(id: string): Promise<void> {
    if (/^[\w-]+$/.test(id)) await rm(join(this.dir, `${id}.json`), { force: true });
  }

  async list(): Promise<MeasurementRecord[]> {
    const names = await readdir(this.dir).catch(() => []);
    const records = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => this.get(n.slice(0, -5))));
    return records.filter((r): r is MeasurementRecord => !!r).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
