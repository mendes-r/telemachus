import { defineConfig } from "vitest/config";

const CLEAN_GIT_ENV = "test/setup/clean-git-env.ts";
const RUN_STATE_INVARIANT = "test/setup/run-state-invariant.ts";

/** The tests that run Measurements. Each starts hundreds of git processes, so `npm run test:fast` leaves them out. */
const BENCHMARKS = [
  "test/engine/benchmark-*.test.ts",
  "test/engine/measurement.test.ts",
  "test/engine/reference-runs.test.ts",
  "test/server/benchmark*-api.test.ts",
];

const project = (name: string, include: string[], setupFiles: string[], exclude: string[] = []) => ({
  test: { name, include, exclude, setupFiles, testTimeout: 20000, pool: "forks" as const },
});

export default defineConfig({
  test: {
    projects: [
      // Loading the engine for the invariant costs more than most UI tests; one that opens an engine imports it itself.
      project("ui", ["test/ui/**/*.test.ts"], [CLEAN_GIT_ENV]),
      project("core", ["test/**/*.test.ts"], [CLEAN_GIT_ENV, RUN_STATE_INVARIANT], ["test/ui/**", ...BENCHMARKS]),
      project("benchmarks", BENCHMARKS, [CLEAN_GIT_ENV, RUN_STATE_INVARIANT]),
    ],
  },
});
