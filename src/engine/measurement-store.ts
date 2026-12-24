import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { isFileId, saveJson } from "./json-files.js";
import type { MeasurementRecord } from "./measurement-record.js";
import type { ResolvedModel } from "./model-profile.js";

/** Where the full record of each Measurement is kept, on this machine only. */
export const MEASUREMENTS_DIR = ".telemachus/measurements";

/** What Telemachus used to save while a Measurement could name its one Setup as a side, which it no longer does. */
interface SidedRecord {
  models?: { setup?: Record<string, ResolvedModel> | ResolvedModel };
  trials?: { side?: "setup" }[];
}

/** Takes the side out of a record saved with one. A Step may itself be named "setup": then its model is a profile. */
function upgrade(record: MeasurementRecord): MeasurementRecord {
  const saved = record as unknown as SidedRecord;
  const models = saved.models?.setup;
  if (models && typeof models.profile !== "string") record.models = models as Record<string, ResolvedModel>;
  for (const trial of saved.trials ?? []) delete trial.side;
  return record;
}

/** Measurement store: one JSON file per Measurement, git-ignored by a `.gitignore` inside its folder. */
export class MeasurementStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, MEASUREMENTS_DIR);
  }

  async save(record: MeasurementRecord): Promise<void> {
    await saveJson(this.dir, join(this.dir, `${record.id}.json`), record);
  }

  async get(id: string): Promise<MeasurementRecord | undefined> {
    if (!isFileId(id)) return undefined;
    try {
      return upgrade(JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as MeasurementRecord);
    } catch {
      return undefined;
    }
  }

  async delete(id: string): Promise<void> {
    if (isFileId(id)) await rm(join(this.dir, `${id}.json`), { force: true });
  }

  async list(): Promise<MeasurementRecord[]> {
    const names = await readdir(this.dir).catch(() => []);
    const records = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => this.get(n.slice(0, -5))));
    return records.filter((r): r is MeasurementRecord => !!r).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
