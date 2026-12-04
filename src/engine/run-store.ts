import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { measurementsOf } from "./measurements.js";
import type { RunRecord } from "./runs.js";

export const RUNS_DIR = ".telemachus/runs";

/** Run store: one JSON file per Run under `.telemachus/runs/`, git-ignored by a `.gitignore` inside it. */
export class RunStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, RUNS_DIR);
  }

  async save(record: RunRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, ".gitignore"), "*\n");
    const file = join(this.dir, `${record.id}.json`);
    // Unique temp name: concurrent saves of one Run must not clobber each other's temp file.
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(record, null, 2));
    await rename(tmp, file);
  }

  async get(id: string): Promise<RunRecord | undefined> {
    if (!/^[\w-]+$/.test(id)) return undefined;
    try {
      const record = JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as RunRecord;
      // Figures are read from the events, so Runs stored before a Step was summed over its Visits read correctly.
      return { ...record, measurements: measurementsOf(record.events) };
    } catch {
      return undefined;
    }
  }

  async list(): Promise<RunRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return [];
    }
    const records = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => this.get(n.slice(0, -5))));
    return records.filter((r): r is RunRecord => !!r).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
