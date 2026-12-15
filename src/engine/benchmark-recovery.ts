/** What becomes of the Benchmark Runs of a Telemachus that stopped before they were over. */
import type { BenchmarkRunStore } from "./benchmark-run-store.js";
import { drivenElsewhere } from "./runs.js";
import { removeTrialRepository } from "./trial-repository.js";
import { validityNotes } from "./validity-notes.js";

const STOPPED = "Telemachus stopped while this Benchmark Run was going";

/** Fails every Benchmark Run left going by a Telemachus that has since stopped, and removes its Trial repositories. */
export async function recoverBenchmarkRuns(workspaceDir: string, store: BenchmarkRunStore): Promise<void> {
  for (const record of await store.list()) {
    if (record.status !== "running" || drivenElsewhere(record.pid)) continue;
    for (const trial of record.trials) {
      if (trial.status !== "waiting" && trial.status !== "running") continue;
      trial.status = "ungraded";
      trial.errorKind = "infrastructure";
      trial.error = STOPPED;
      if (trial.repository && !record.keepTrialRepositories) {
        await removeTrialRepository(workspaceDir, trial.repository);
        delete trial.repository;
      }
    }
    delete record.pause;
    record.status = "failed";
    record.error = STOPPED;
    record.finishedAt = new Date().toISOString();
    record.validityNotes = validityNotes(record);
    await store.save(record);
  }
}
