import { execFileSync } from "node:child_process";
import { delimiter, dirname } from "node:path";
import { defineConfig } from "vitest/config";

const CLEAN_GIT_ENV = "test/setup/clean-git-env.ts";
const RUN_STATE_INVARIANT = "test/setup/run-state-invariant.ts";

/**
 * On macOS `/usr/bin/git` is a stub that looks up the real git each time it is started, which takes longer than most git
 * commands. The tests start thousands, so they find the real one first.
 */
function pathWithRealGit(): string | undefined {
  const path = process.env["PATH"];
  if (process.platform !== "darwin") return path;
  try {
    if (execFileSync("which", ["git"], { encoding: "utf8" }).trim() !== "/usr/bin/git") return path;
    const git = execFileSync("xcrun", ["-f", "git"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return [dirname(git), path].join(delimiter);
  } catch {
    return path;
  }
}
const env = { PATH: pathWithRealGit() };

/** The tests that run Measurements. Each starts hundreds of git processes, so `npm run test:fast` leaves them out. */
const BENCHMARKS = [
  "test/engine/benchmark-*.test.ts",
  "test/engine/measurement.test.ts",
  "test/engine/reference-runs.test.ts",
  "test/server/benchmark*-api.test.ts",
];

const project = (name: string, include: string[], setupFiles: string[], exclude: string[] = []) => ({
  test: { name, include, exclude, setupFiles, env, testTimeout: 20000, pool: "forks" as const },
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
