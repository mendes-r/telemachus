import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { ANSWER_CASE, benchmarkWorkspace, commit, WRITER } from "../support/benchmark-fixture.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
const opened: Opened[] = [];
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => {
  const made = await benchmarkWorkspace(...args);
  opened.push(made);
  return made;
};
afterEach(async () => {
  for (const { engine, ws } of opened.splice(0)) {
    await engine.idle();
    await engine.close();
    ws.cleanup();
  }
});

const FILE = ".telemachus/workflows/writer.yaml";
const TWO = { a: ANSWER_CASE, b: ANSWER_CASE };

/** Measures the Workflow as the working copy has it now, and waits for the result. */
const measure = async (made: Opened, more: Record<string, unknown> = {}) => {
  const { id, done } = await made.engine.measureBenchmark({
    benchmark: "answers",
    workflowId: "writer",
    k: 2,
    concurrency: 1,
    ...more,
  });
  await done;
  return (await made.engine.benchmarkResult(id))!;
};

it("measures one Setup alone, with no commit, and keeps a small summary outside the Workflow file", async () => {
  const made = await workspace({ cases: TWO });
  made.ws.write({ [FILE]: `${WRITER}\n# edited\n` });

  const run = await measure(made);

  expect(run).toMatchObject({ benchmark: "answers", workflowId: "writer", k: 2 });
  expect(run.setup).toMatch(/^[0-9a-f]{64}$/);
  expect(run.version).toBeUndefined();
  expect(run.cases.map((c) => [c.case, c.passRate])).toEqual([
    ["a", 1],
    ["b", 1],
  ]);
  expect(run.cases[0]!.grades).toEqual([1, 1]);
  const stored = join(made.ws.dir, ".telemachus/benchmark-results/writer", `${run.id}.json`);
  expect(JSON.parse(readFileSync(stored, "utf8"))).toMatchObject({ id: run.id, setup: run.setup });
  expect(readFileSync(join(made.ws.dir, FILE), "utf8")).toBe(`${WRITER}\n# edited\n`);
  expect(await made.engine.benchmarkResults("writer")).toHaveLength(1);
  expect(await made.engine.benchmarkResults("other")).toEqual([]);
  // The heavy detail is the Benchmark Run, kept locally, with one Trial per Case and number and no second side.
  const record = await made.engine.getBenchmarkRun(run.id);
  expect(record!.trials).toHaveLength(4);
  expect(record!.comparison).toBeUndefined();
  expect((await made.engine.benchmarkRunSetup(run.id, "setup"))?.hash).toBe(run.setup);
});

it("compares any two stored Benchmark Runs later, and keeps an earlier Comparison when one is made again", async () => {
  const made = await workspace({ cases: TWO });
  const first = await measure(made);
  made.ws.write({ [FILE]: `${WRITER}\n# edited\n` });
  const second = await measure(made);

  const one = await made.engine.compareBenchmarkRuns({ baseline: first.id, candidate: second.id });
  const again = await made.engine.compareBenchmarkRuns({
    baseline: first.id,
    candidate: second.id,
    margin: 0.3,
    guardrails: { cost: 0.5 },
  });

  expect(one).toMatchObject({ benchmark: "answers", margin: 0.1, excluded: [] });
  expect(one.baseline).toMatchObject({ id: first.id, setup: first.setup });
  expect(one.comparison).toMatchObject({ cases: 2, verdict: "no-meaningful-difference" });
  expect(again.id).not.toBe(one.id);
  expect(again).toMatchObject({ margin: 0.3, guardrails: { cost: 0.5 } });
  const all = await made.engine.benchmarkComparisons();
  expect(all.map((c) => c.id).sort()).toEqual([one.id, again.id].sort());
  expect(await made.engine.benchmarkComparison(one.id)).toEqual(one);
  // Stored with the results of the candidate's Workflow.
  expect(readdirSync(join(made.ws.dir, ".telemachus/benchmark-results/writer/comparisons"))).toHaveLength(2);
});

it("pairs only Cases and Graders unchanged since both were measured, and lists the rest as excluded", async () => {
  const made = await workspace({ cases: { a: ANSWER_CASE, b: ANSWER_CASE, c: ANSWER_CASE } });
  const first = await measure(made);
  const root = ".telemachus/benchmarks/answers";
  commit(
    made.ws,
    {
      [`${root}/cases/a.yaml`]: readFileSync(join(made.ws.dir, `${root}/cases/a.yaml`), "utf8").replace(
        `text: "42"`,
        `text: "43"`,
      ),
      [`${root}/cases/b/check/answer.sh`]: 'test "$(cat answer.txt)" = 42 || exit 1\n',
    },
    "change",
  );
  const second = await measure(made);

  const { excluded, comparison } = await made.engine.compareBenchmarkRuns({
    baseline: first.id,
    candidate: second.id,
  });

  expect(excluded).toEqual([
    { case: "a", reason: "case-changed" },
    { case: "b", reason: "grader-changed" },
  ]);
  expect(comparison.cases).toBe(1);
  expect(comparison.verdict).toBe("cant-tell");
});

it("says can't tell, and why, when too few pairs remain", async () => {
  const made = await workspace();
  const first = await measure(made);
  const second = await measure(made);

  const stored = await made.engine.compareBenchmarkRuns({ baseline: first.id, candidate: second.id });

  expect(stored.comparison.verdict).toBe("cant-tell");
  expect(stored.tooFewPairs).toBe(true);
});

it("refuses to compare Benchmark Runs of different Benchmarks, an unknown one, or one with itself", async () => {
  const made = await workspace();
  const first = await measure(made);

  await expect(made.engine.compareBenchmarkRuns({ baseline: first.id, candidate: first.id })).rejects.toMatchObject({
    code: "invalid-comparison",
  });
  await expect(made.engine.compareBenchmarkRuns({ baseline: first.id, candidate: "nope" })).rejects.toMatchObject({
    code: "unknown-benchmark-result",
  });
  await expect(
    made.engine.compareBenchmarkRuns({ baseline: first.id, candidate: first.id, margin: 5 }),
  ).rejects.toMatchObject({ code: "invalid-comparison" });
});

it("never lays results into a Trial repository, even when the Case's commit holds them", async () => {
  const made = await workspace({
    files: { ".telemachus/benchmark-results/writer/old.json": "{}", "keep.txt": "x\n" },
  });
  const run = await measure(made, { keepTrialRepositories: true });
  const record = await made.engine.getBenchmarkRun(run.id);
  const repository = join(made.ws.dir, record!.trials[0]!.repository!);

  expect(existsSync(join(repository, "keep.txt"))).toBe(true);
  expect(existsSync(join(repository, ".telemachus/benchmark-results"))).toBe(false);
});

/** A finished Benchmark Run as the version that measured two Setups and compared them as it went kept it. */
const LEGACY = {
  id: "legacy-1",
  benchmark: "answers",
  benchmarkCommit: "abc",
  baseline: { workflowId: "writer", workflowFile: FILE, setup: "a".repeat(64) },
  candidate: { workflowId: "writer", workflowFile: FILE, setup: "b".repeat(64) },
  k: 2,
  margin: 0.2,
  concurrency: 1,
  verdictBy: "wins",
  keepTrialRepositories: false,
  status: "finished",
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:05:00.000Z",
  trials: [],
  comparison: { verdict: "better", cases: 1 },
};

it("lists a legacy two-sided Benchmark Run as a legacy Comparison with its Verdict, and never compares it again", async () => {
  const made = await workspace();
  mkdirSync(join(made.ws.dir, ".telemachus/benchmark-runs"), { recursive: true });
  writeFileSync(join(made.ws.dir, ".telemachus/benchmark-runs/legacy-1.json"), JSON.stringify(LEGACY));
  const measured = await measure(made);

  const all = await made.engine.benchmarkComparisons();
  const found = all.find((c) => c.id === LEGACY.id)!;

  expect(found).toMatchObject({
    legacy: true,
    benchmark: "answers",
    margin: 0.2,
    excluded: [],
    comparison: { verdict: "better" },
    baseline: { workflowId: "writer", setup: LEGACY.baseline.setup },
    candidate: { workflowId: "writer", setup: LEGACY.candidate.setup },
  });
  expect(await made.engine.benchmarkComparison(LEGACY.id)).toEqual(found);
  expect(all.every((c) => c.id !== measured.id)).toBe(true);
  expect(await made.engine.benchmarkResults("writer")).toHaveLength(1);
  await expect(made.engine.compareBenchmarkRuns({ baseline: LEGACY.id, candidate: measured.id })).rejects.toMatchObject(
    { code: "unknown-benchmark-result" },
  );
}, 60_000);

it("refuses a guardrail limit below 0 or of no known measurement when comparing", async () => {
  const made = await workspace();
  const [first, second] = [await measure(made), await measure(made)];

  for (const guardrails of [{ cost: -0.1 }, { turns: Number.NaN }, { tokens: 1 } as object])
    await expect(
      made.engine.compareBenchmarkRuns({ baseline: first.id, candidate: second.id, guardrails }),
    ).rejects.toMatchObject({ code: "invalid-comparison" });
  expect(await made.engine.benchmarkComparisons()).toEqual([]);
});
