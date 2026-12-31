import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { isFileId, saveJson } from "./json-files.js";
import { measurementsOf } from "./measurements.js";
import { runState } from "./run-state.js";
import type { RunRecord } from "./runs.js";

export const RUNS_DIR = ".telemachus/runs";

/**
 * Fills in figures a record written by an earlier Telemachus doesn't have: they read as 0, and Visits as 1 each.
 * The Run's figures are worked out again from its measurements, which every record has kept among its events: an
 * earlier Telemachus kept only the last Visit of a looped Step in them.
 */
function upgrade(record: RunRecord): RunRecord {
  const events = record.events ?? [];
  for (const e of events) {
    if (e.type !== "step-measured") continue;
    const m = e.measure;
    m.turns ??= 0;
    m.estimatedCostUsd ??= 0;
    m.credits ??= 0;
    m.questions ??= 0;
    m.waitedMs ??= 0;
    m.visits ??= 1;
  }
  // An approval decided before its time was kept in the event has it in the record's approvals, in the same order.
  const decided = events.filter((e) => e.type === "approval-decided");
  decided.forEach((e, i) => {
    if (e.at === undefined && record.approvals?.[i]) e.at = record.approvals[i].at;
  });
  record.measurements = measurementsOf(events);
  // A Run paused by an earlier Telemachus has its one pause in fields of other names.
  const { pendingApproval: _a, pendingResume: _r, ...rest } = record as RunRecord & Record<string, unknown>;
  if (rest.status !== "paused" || rest.pauses) return rest;
  return { ...rest, pauses: runState(events).pauses };
}

/** Run store: one JSON file per Run under `.telemachus/runs/`, git-ignored by a `.gitignore` inside it. */
export class RunStore {
  private readonly dir: string;
  /** By Run id, the save under way. */
  private readonly saving = new Map<string, Promise<void>>();
  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, RUNS_DIR);
  }

  /** Saves of one Run are made in turn, so that an earlier one never replaces a later one. */
  async save(record: RunRecord): Promise<void> {
    const { id } = record;
    const write = () => saveJson(this.dir, join(this.dir, `${id}.json`), record);
    const saving = (this.saving.get(id) ?? Promise.resolve()).then(write, write);
    this.saving.set(id, saving);
    try {
      await saving;
    } finally {
      if (this.saving.get(id) === saving) this.saving.delete(id);
    }
  }

  async delete(id: string): Promise<void> {
    if (!isFileId(id)) return;
    await rm(join(this.dir, `${id}.json`), { force: true });
  }

  async get(id: string): Promise<RunRecord | undefined> {
    if (!isFileId(id)) return undefined;
    try {
      return upgrade(JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as RunRecord);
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
