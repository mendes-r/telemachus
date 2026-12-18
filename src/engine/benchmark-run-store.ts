import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BenchmarkRunRecord, Side } from "./benchmark-run-record.js";

/** Where the full record of each Benchmark Run is kept, on this machine only. */
export const MEASUREMENTS_DIR = ".telemachus/measurements";

/** Benchmark Run store: one JSON file per Benchmark Run, git-ignored by a `.gitignore` inside its folder. */
export class BenchmarkRunStore {
  private readonly dir: string;
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, MEASUREMENTS_DIR);
  }

  /** Where the copy of one side's Setup is kept, beside the record. */
  setupDir(id: string, side: Side): string {
    return join(this.dir, id, side);
  }

  async save(record: BenchmarkRunRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, ".gitignore"), "*\n");
    const file = join(this.dir, `${record.id}.json`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(record, null, 2));
    await rename(tmp, file);
  }

  async get(id: string): Promise<BenchmarkRunRecord | undefined> {
    if (!/^[\w-]+$/.test(id)) return undefined;
    try {
      return JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as BenchmarkRunRecord;
    } catch {
      return undefined;
    }
  }

  async list(): Promise<BenchmarkRunRecord[]> {
    const names = await readdir(this.dir).catch(() => []);
    const records = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => this.get(n.slice(0, -5))));
    return records.filter((r): r is BenchmarkRunRecord => !!r).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
