/**
 * What a Benchmark Run keeps to tell, later, whether a Benchmark Case or its Grader is the one another Benchmark Run
 * measured: a hash of each, by the content of the files they read.
 */
import { createHash } from "node:crypto";
import type { Benchmark } from "./benchmarks.js";

/** The hashes of one Benchmark Case: what it starts from and is given, and what grades it. */
export interface CaseHashes {
  case: string;
  grader: string;
}

/** JSON with the keys of every object in order, so that how a file orders them changes nothing. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

const sha = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

/** By Case id. A Case's hash covers its start and Run Inputs; its Grader's, the Grader itself and its hidden files. */
export function caseHashes({ cases }: Benchmark): Record<string, CaseHashes> {
  const tree = (files: { path: string; mode: string; id: string }[]) =>
    files.map(({ path, mode, id }) => [path, mode, id]).sort();
  return Object.fromEntries(
    cases.map(({ id, start, inputs, grader, hidden }) => [
      id,
      {
        case: sha({ start: "commit" in start ? start.commit : tree(start.files), inputs }),
        grader: sha({ grader, hidden: tree(hidden) }),
      },
    ]),
  );
}
