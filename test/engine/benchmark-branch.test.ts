import { afterEach, expect, it } from "vitest";
import {
  ANSWER_CASE,
  benchmarkWorkspace,
  git,
  listOnBranch,
  measureOne,
  readOnBranch,
  WRITER,
} from "../support/benchmark-fixture.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

/** Everything of the Workspace that a write to the branch must not change. */
const outside = (made: Opened) => {
  const { dir } = made.ws;
  return {
    head: git(dir, "rev-parse", "HEAD"),
    branch: git(dir, "branch", "--show-current"),
    status: git(dir, "status", "--porcelain"),
    index: git(dir, "ls-files", "-s"),
    others: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/", "refs/tags/")
      .split("\n")
      .filter((line) => !line.startsWith("refs/heads/telemachus/benchmarks "))
      .join("\n"),
  };
};
const branchLog = (made: Opened) => git(made.ws.dir, "log", "--format=%s", "telemachus/benchmarks").split("\n");

it("keeps a Workflow's Benchmark on the orphan branch telemachus/benchmarks, found by the Workflow", async () => {
  opened = await benchmarkWorkspace();

  const draft = await opened.engine.benchmark("writer");

  expect(draft).toMatchObject({ id: "writer", judges: [], cases: [{ id: "forty-two", problems: [] }] });
  expect(await opened.engine.benchmarks()).toEqual([{ id: "writer", cases: ["forty-two"] }]);
  expect(await listOnBranch(opened.ws, "writer")).toEqual([
    "writer/cases/forty-two.yaml",
    "writer/cases/forty-two/check/answer.sh",
    "writer/settings.yaml",
  ]);
  // No parent: the branch has a root of its own.
  expect(git(opened.ws.dir, "rev-list", "--max-parents=0", "telemachus/benchmarks")).toHaveLength(40);
});

it("has no Benchmark for a Workflow that has none, and refuses one that does not exist", async () => {
  opened = await benchmarkWorkspace({ workflows: { writer: WRITER, other: WRITER.replace("Writer", "Other") } });

  await opened.engine.deleteBenchmark("other");

  expect(await opened.engine.benchmarks()).toEqual([{ id: "writer", cases: ["forty-two"] }]);
  expect(await opened.engine.benchmark("other")).toMatchObject({ id: "other", cases: [] });
  await expect(opened.engine.benchmark("nothing")).rejects.toMatchObject({ code: "unknown-workflow" });
  await expect(measureOne(opened.engine, { workflowId: "other" })).rejects.toMatchObject({
    code: "unknown-benchmark",
  });
});

it("makes one commit on the branch for each setting, case and Benchmark Run summary, touching nothing else", async () => {
  opened = await benchmarkWorkspace();
  const before = outside(opened);
  const commits = () => branchLog(opened!).length;
  const start = commits();

  await opened.engine.setBenchmarkSettings("writer", { allowedHosts: ["example.com"], timeLimitMinutes: 7 });
  expect(commits()).toBe(start + 1);
  await opened.engine.addBenchmarkCase("writer", { id: "second", commit: opened.base, inputs: { text: "1" } });
  expect(commits()).toBe(start + 2);
  await opened.engine.saveBenchmarkCase("writer", "second", {
    commit: opened.base,
    inputs: { text: "2" },
    grader: { type: "command", run: "test -f answer.txt", timeoutSeconds: 60 },
  });
  expect(commits()).toBe(start + 3);
  const run = await (await measureOne(opened.engine, { k: 1, concurrency: 1 })).done;
  expect(run.status).toBe("finished");
  // The summary of the Benchmark Run, and nothing but it, was written then.
  expect(commits()).toBe(start + 4);
  expect(await readOnBranch(opened.ws, `writer/runs/${run.id}.json`)).toContain(run.id);

  expect(outside(opened)).toEqual(before);
  expect(await readOnBranch(opened.ws, "writer/settings.yaml")).toContain("example.com");
  expect((await opened.engine.benchmark("writer")).timeLimitMinutes).toBe(7);
  expect(git(opened.ws.dir, "show", "-s", "--format=%an <%ae>", "telemachus/benchmarks")).toBe(
    "Telemachus <telemachus@localhost>",
  );
});

it("keeps writes made together, so that none is lost", async () => {
  opened = await benchmarkWorkspace();

  await Promise.all(
    ["a", "b", "c", "d"].map((id) =>
      opened!.engine.addBenchmarkCase("writer", { id, commit: opened!.base, inputs: { text: id } }),
    ),
  );

  expect((await opened.engine.benchmarks())[0]!.cases).toEqual(["a", "b", "c", "d", "forty-two"]);
});

it("checks the Run Inputs of a Case against the Workflow's, since a Benchmark has none of its own", async () => {
  opened = await benchmarkWorkspace();

  await expect(
    opened.engine.addBenchmarkCase("writer", { id: "stray", commit: opened.base, inputs: { nope: "x" } }),
  ).rejects.toMatchObject({ problems: ['Input "text" is required', 'Input "nope" is not declared by the Workflow'] });
  await expect(
    opened.engine.addBenchmarkCase("writer", { id: "bad", commit: opened.base, inputs: { text: 1 } }),
  ).rejects.toMatchObject({ problems: ['Input "text" must be a string'] });
});

it("measures and compares on cases stored on the branch, without a commit of the Designer's", async () => {
  opened = await benchmarkWorkspace({ cases: { a: ANSWER_CASE, b: ANSWER_CASE } });
  const before = outside(opened);

  const first = await (await measureOne(opened.engine, { k: 1, concurrency: 1 })).done;
  opened.ws.write({ ".telemachus/workflows/writer.yaml": `${WRITER}\n# edited\n` });
  const second = await (await measureOne(opened.engine, { k: 1, concurrency: 1 })).done;
  const compared = await opened.engine.compareBenchmarkRuns({ baseline: first.id, candidate: second.id });

  expect(first.benchmark).toBe("writer");
  expect(first.benchmarkCommit).toMatch(/^[0-9a-f]{40}$/);
  expect(compared.excluded).toEqual([]);
  expect(await opened.engine.benchmarkResults("writer")).toHaveLength(2);
  expect(await listOnBranch(opened.ws, "writer/comparisons")).toHaveLength(1);
  // Only the Workflow file the test edited is dirty: no Benchmark file is in the working copy.
  expect(outside(opened).head).toBe(before.head);
  expect(outside(opened).status).toBe("M .telemachus/workflows/writer.yaml");
  expect(git(opened.ws.dir, "ls-files", ".telemachus")).not.toContain("benchmark");
});

it("labels a result on the branch", async () => {
  opened = await benchmarkWorkspace({
    files: {
      ".telemachus/model-profiles.yaml": "profiles:\n  - { name: Grading, provider: anthropic, model: m-judge }\n",
    },
    benchmark: "judges: [Grading]\n",
    cases: { judged: { yaml: 'inputs: { text: "42" }\ngrader: { type: judge, rubric: Holds 42. }\n' } },
  });

  expect(await opened.engine.calibration("writer")).toMatchObject({ passes: 0, fails: 0 });
  expect((await opened.engine.benchmark("writer")).judges).toEqual(["Grading"]);
});
