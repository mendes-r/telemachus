import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import { benchmarkWorkspace, commit, git, WRITER } from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const read = (dir: string, path: string) => readFileSync(join(dir, ".telemachus/benchmarks", path), "utf8");

const ANSWER_GRADER = { type: "command" as const, run: 'test "$(cat answer.txt)" = 7' };

it("makes a Benchmark Case from a Run's base commit and Run Inputs, for the Designer to give a Grader and commit", async () => {
  const { ws, engine, side } = await workspace();
  const started = await engine.startRun("writer", { text: "7" });
  await started.done;
  const head = git(ws.dir, "rev-parse", "HEAD");

  const made = await engine.addBenchmarkCaseFromRun("answers", started.id);

  expect(made).toMatchObject({ commit: head, inputs: { text: "7" }, problems: ["it has no Grader yet"] });
  expect(made.id).toBe(`run-${started.id.slice(0, 8)}`);
  expect(parse(read(ws.dir, `answers/cases/${made.id}.yaml`))).toEqual({ commit: head, inputs: { text: "7" } });
  // Telemachus never commits: the Case is left for the Designer.
  expect(git(ws.dir, "rev-parse", "HEAD")).toBe(head);
  expect((await engine.benchmarks())[0]!.uncommitted).toEqual([`.telemachus/benchmarks/answers/cases/${made.id}.yaml`]);

  commit(ws, {}, "case without a Grader");
  const request = { benchmark: "answers", baseline: await side(), candidate: await side(), k: 1 };
  await expect(engine.startBenchmarkRun(request)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining(`cases/${made.id}.yaml: it has no Grader yet`),
  });

  await engine.saveBenchmarkCase("answers", made.id, { commit: head, inputs: { text: "7" }, grader: ANSWER_GRADER });
  commit(ws, {}, "give it a Grader");
  const run = await (await engine.startBenchmarkRun(request)).done;
  expect(run.status).toBe("finished");
  expect(run.trials.filter((t) => t.case === made.id).map((t) => t.grade)).toEqual([1, 1]);
});

it("writes a Benchmark and its Cases as plain YAML and reads back what was written", async () => {
  // A Workflow has to declare every Run Input of the Benchmark it is compared on.
  const writer = WRITER.replace("steps:", "  - { name: note, type: string, required: false }\nsteps:");
  const { ws, engine, base, side } = await workspace({ workflows: { writer } });

  const created = await engine.createBenchmark({
    name: "Parser fixes",
    inputs: [
      { name: "text", type: "string" },
      { name: "note", type: "string", required: false },
    ],
  });
  expect(created).toMatchObject({ id: "parser-fixes", name: "Parser fixes", cases: [] });
  expect(parse(read(ws.dir, "parser-fixes/benchmark.yaml"))).toEqual({
    name: "Parser fixes",
    inputs: [
      { name: "text", type: "string" },
      { name: "note", type: "string", required: false },
    ],
  });

  const grader = { type: "command" as const, setup: "true", run: "sh check.sh\necho done", timeoutSeconds: 30 };
  const added = await engine.addBenchmarkCase("parser-fixes", {
    id: "quoting",
    commit: "HEAD",
    inputs: { text: "7" },
    grader,
    reference: { patch: "--- a/x\n+++ b/x" },
  });
  const head = git(ws.dir, "rev-parse", "HEAD");
  // HEAD is pinned to the commit it names, and a patch ends its last line, or git would not apply it.
  const written = { commit: head, inputs: { text: "7" }, grader, reference: { patch: "--- a/x\n+++ b/x\n" } };
  expect(parse(read(ws.dir, "parser-fixes/cases/quoting.yaml"))).toEqual(written);
  expect(added).toEqual({ id: "quoting", ...written, hidden: [], startingFiles: [], problems: [] });

  ws.write({ ".telemachus/benchmarks/parser-fixes/cases/quoting/check/x.sh": "exit 0\n" });
  expect((await engine.benchmark("parser-fixes")).cases).toEqual([{ ...added, hidden: ["check/x.sh"] }]);

  // The default timeout and empty inputs stay out of the file.
  await engine.saveBenchmarkCase("parser-fixes", "quoting", {
    commit: base.slice(0, 10),
    inputs: { text: "8" },
    grader: { type: "command", run: "true", timeoutSeconds: 600 },
    reference: { commit: "HEAD" },
  });
  expect(parse(read(ws.dir, "parser-fixes/cases/quoting.yaml"))).toEqual({
    commit: base,
    inputs: { text: "8" },
    grader: { type: "command", run: "true" },
    reference: { commit: head },
  });

  // What is committed is what a Benchmark Run reads. Its Grader has to fail on the untouched Case commit.
  await engine.saveBenchmarkCase("parser-fixes", "quoting", {
    commit: base,
    inputs: { text: "8" },
    grader: { type: "command", run: "test -f answer.txt" },
  });
  commit(ws, {}, "benchmark");
  const request = { benchmark: "parser-fixes", baseline: await side(), candidate: await side(), k: 1 };
  const run = await (await engine.startBenchmarkRun(request)).done;
  expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);

  await engine.deleteBenchmarkCase("parser-fixes", "quoting");
  expect((await engine.benchmark("parser-fixes")).cases).toEqual([]);
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/parser-fixes/cases/quoting"))).toBe(false);
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/parser-fixes/cases/quoting.yaml"))).toBe(false);
});

it("refuses what a Benchmark Run would not take, and writes nothing", async () => {
  const { ws, engine, base } = await workspace();
  const good = { commit: base, inputs: { text: "1" } };

  await expect(engine.addBenchmarkCase("answers", { id: "forty-two", ...good })).rejects.toMatchObject({
    code: "benchmark-case-exists",
  });
  await expect(engine.addBenchmarkCase("answers", { id: "../out", ...good })).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  await expect(
    engine.addBenchmarkCase("answers", { id: "a", commit: "no-such-branch", inputs: { text: "1" } }),
  ).rejects.toMatchObject({ problems: ['there is no commit "no-such-branch" in this Workspace'] });
  await expect(
    engine.addBenchmarkCase("answers", { id: "a", commit: base, inputs: { other: "1" } }),
  ).rejects.toMatchObject({
    problems: ['Input "text" is required', 'Input "other" is not declared by the Benchmark'],
  });
  await expect(
    engine.addBenchmarkCase("answers", { id: "a", ...good, grader: { type: "command", run: "" } }),
  ).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(engine.saveBenchmarkCase("answers", "a", good)).rejects.toMatchObject({
    code: "unknown-benchmark-case",
  });
  await expect(engine.benchmark("../x")).rejects.toMatchObject({ code: "unknown-benchmark" });
  await expect(engine.createBenchmark({ name: " " })).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(
    engine.createBenchmark({
      name: "Twice",
      inputs: [
        { name: "a", type: "string" },
        { name: "a", type: "number" },
      ],
    }),
  ).rejects.toMatchObject({ problems: ['Run Input "a" is declared twice'] });
  expect(git(ws.dir, "status", "--porcelain")).toBe("");

  // A second Benchmark of the same name gets a folder of its own.
  expect((await engine.createBenchmark({ name: "Answers" })).id).toBe("answers-2");
});

it("says what is wrong with a hand-written Case instead of leaving it out", async () => {
  const { ws, engine } = await workspace();
  ws.write({
    ".telemachus/benchmarks/answers/cases/broken.yaml": "commit: main\ngrader: [\n",
    ".telemachus/benchmarks/answers/cases/stale.yaml": `commit: "0000000000000000000000000000000000000000"\n`,
  });

  const { cases } = await engine.benchmark("answers");

  expect(cases.map((c) => c.id)).toEqual(["broken", "forty-two", "stale"]);
  expect(cases[0]).toMatchObject({ unreadable: true, problems: [expect.stringContaining("not valid YAML")] });
  expect(cases[1]!.problems).toEqual([]);
  expect(cases[2]!.problems).toEqual([
    'there is no commit "0000000000000000000000000000000000000000" in this Workspace',
    'Input "text" is required',
    "it has no Grader yet",
  ]);
});

it("makes no Benchmark Case from a Trial, an unknown Run, or one whose Run Inputs the Benchmark does not take", async () => {
  const { engine, side } = await workspace();
  const request = { benchmark: "answers", baseline: await side(), candidate: await side(), k: 1 };
  const benchmarkRun = await (await engine.startBenchmarkRun(request)).done;

  await expect(engine.addBenchmarkCaseFromRun("answers", benchmarkRun.trials[0]!.runId!)).rejects.toMatchObject({
    code: "run-is-trial",
  });
  await expect(engine.addBenchmarkCaseFromRun("answers", "none")).rejects.toMatchObject({ code: "unknown-run" });

  const run = await engine.startRun("writer", { text: "7" });
  await run.done;
  const other = await engine.createBenchmark({ name: "Other", inputs: [{ name: "issue", type: "string" }] });
  await expect(engine.addBenchmarkCaseFromRun(other.id, run.id)).rejects.toMatchObject({
    code: "invalid-benchmark",
    problems: ['Input "issue" is required', 'Input "text" is not declared by the Benchmark'],
  });

  // The same Run can be made a Case twice over.
  const first = await engine.addBenchmarkCaseFromRun("answers", run.id);
  expect((await engine.addBenchmarkCaseFromRun("answers", run.id)).id).toBe(`${first.id}-2`);
});

it("lists the newest commits of the Workspace", async () => {
  const { ws, engine, base } = await workspace();
  const commits = await engine.recentCommits();
  expect(commits.map((c) => c.commit)).toEqual([git(ws.dir, "rev-parse", "HEAD"), base]);
  expect(commits[0]!.message).toBe("benchmark");
});
