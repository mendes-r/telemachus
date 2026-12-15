import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, expect, it } from "vitest";
import { systemSandbox } from "../../src/engine/index.js";
import { benchmarkWorkspace, commit } from "../support/benchmark-fixture.js";

const EXAMPLES = join(import.meta.dirname, "../../examples/benchmarks");

const filesOf = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesOf(path) : [path];
  });

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let open: Opened | undefined;
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

/** Copies an example Benchmark into a Workspace that has none of its history, as a Designer would, and commits it. */
async function installed(name: string, options: Parameters<typeof benchmarkWorkspace>[0] = {}) {
  open = await benchmarkWorkspace({ cases: {}, ...options });
  const source = join(EXAMPLES, name);
  commit(
    open.ws,
    Object.fromEntries(
      filesOf(source).map((file) => [
        `.telemachus/benchmarks/${name}/${relative(source, file)}`,
        readFileSync(file, "utf8"),
      ]),
    ),
    `install ${name}`,
  );
  return open;
}

const unavailable = await systemSandbox().unavailable();

const CASES = ["csv-quoted-commas", "group-by", "paginate-off-by-one", "retry-attempts", "slugify"];

it("code-tasks: every Case fails on its untouched Starting Files and passes with its reference", async () => {
  const { engine } = await installed("code-tasks");

  const check = await engine.checkGraders("code-tasks");

  expect(check.cases.map((c) => c.case).sort()).toEqual([
    "csv-quoted-commas",
    "group-by",
    "paginate-off-by-one",
    "retry-attempts",
    "slugify",
  ]);
  for (const checked of check.cases)
    expect(checked, checked.case).toEqual({ ...checked, referenced: true, problems: [] });
});

it.skipIf(unavailable)(
  `code-tasks: the Grader check also passes under Trial Confinement${unavailable ? ` (skipped: ${unavailable})` : ""}`,
  async () => {
    const { engine } = await installed("code-tasks", { options: { sandbox: systemSandbox() } });

    const check = await engine.checkGraders("code-tasks");

    expect(check.unconfinable).toBeUndefined();
    expect(check.cases.map((c) => c.case).sort()).toEqual(CASES);
    for (const checked of check.cases) expect(checked.problems, checked.case).toEqual([]);
  },
);
