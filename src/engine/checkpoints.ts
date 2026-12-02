import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { RUNS_DIR } from "./run-store.js";

/**
 * Graph checkpoints live in a SQLite file beside the Run records, so a paused Run survives a restart of Telemachus.
 * They hold Step Outputs and Run Inputs only, never environment values; the directory is git-ignored.
 */
export function openCheckpointer(workspaceDir: string): SqliteSaver & { close(): void } {
  const dir = join(workspaceDir, RUNS_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "*\n");
  const saver = SqliteSaver.fromConnString(join(dir, "checkpoints.sqlite"));
  return Object.assign(saver, { close: () => void saver.db.close() });
}
