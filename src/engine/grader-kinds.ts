/** What differs between the kinds of Grader besides how each grades. Pure, so the UI uses it too. */
import type { Grader } from "./benchmarks.js";

/** For a command Grader's `setup` and `run` together. */
export const DEFAULT_GRADER_TIMEOUT_SECONDS = 600;

/**
 * Whether a kind of Grader can be tried on a commit, with no Trial: only then does the Grader check run it, and only then
 * is a Benchmark Case's reference of any use. An Output Field Grader reads a Trial's Output, and a Judge Grader what a
 * Trial left behind.
 */
export const TRIABLE_ON_A_COMMIT: Record<Grader["type"], boolean> = {
  command: true,
  "output-field": false,
  judge: false,
};

/** A Grader as a Benchmark Case's file holds it: without what is only the default. */
export function withoutDefaults<G extends { type: Grader["type"]; timeoutSeconds?: number }>(grader: G) {
  const { timeoutSeconds, ...rest } = grader;
  return timeoutSeconds === DEFAULT_GRADER_TIMEOUT_SECONDS ? rest : grader;
}

/** How long a Trial's Run may take, in minutes, when its Benchmark names no time limit. */
export const DEFAULT_TIME_LIMIT_MINUTES = 60;
