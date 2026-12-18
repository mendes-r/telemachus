/**
 * The hash of the open Workflow's Setup as its files are now, to tell whether a Benchmark Run measured it as it is. Read
 * again when its file changes, when a Benchmark is written and when the window is focused (a skill edited elsewhere
 * changes it too).
 */
import { api } from "./api.js";
import { useFetched } from "./use-fetched.js";

const stamps = new WeakMap<object, number>();
let next = 0;
/** A number for each object, so that a new entry for the same file reads the hash again. */
const stampOf = (o: object | undefined) => {
  if (!o) return 0;
  if (!stamps.has(o)) stamps.set(o, ++next);
  return stamps.get(o)!;
};

export function useSetupHash(workflowId: string | null, entry: object | undefined): string | undefined {
  const fetched = useFetched(`setup ${workflowId} ${stampOf(entry)}`, () =>
    workflowId ? api.workflows.setup(workflowId).then((r) => r.hash) : Promise.resolve(undefined),
  );
  return fetched.value;
}
