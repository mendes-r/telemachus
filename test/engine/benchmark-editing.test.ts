import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import {
  benchmarkWorkspace,
  git,
  listOnBranch,
  measureOne,
  onBranch,
  readOnBranch,
  WRITER,
} from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const ANSWER_GRADER = { type: "command" as const, run: 'test "$(cat answer.txt)" = 7' };
const base64 = (text: string) => Buffer.from(text).toString("base64");

it("makes a Benchmark Case from a Run's base commit and Run Inputs, for the Designer to give a Grader", async () => {
  const { ws, engine, side } = await workspace();
  const started = await engine.startRun("writer", { text: "7" });
  await started.done;
  const head = git(ws.dir, "rev-parse", "HEAD");

  const made = await engine.addBenchmarkCaseFromRun("writer", started.id);

  expect(made).toMatchObject({ commit: head, inputs: { text: "7" }, problems: ["it has no Grader yet"] });
  expect(made.id).toBe(`run-${started.id.slice(0, 8)}`);
  expect(parse((await readOnBranch(ws, `writer/cases/${made.id}.yaml`))!)).toEqual({
    commit: head,
    inputs: { text: "7" },
  });
  // It is on the branch: the Designer's branch, index and working copy have nothing to commit.
  expect(git(ws.dir, "rev-parse", "HEAD")).toBe(head);
  expect(git(ws.dir, "status", "--porcelain")).toBe("");

  const request = { setup: await side(), k: 1 };
  await expect(measureOne(engine, request)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining(`cases/${made.id}.yaml: it has no Grader yet`),
  });

  await engine.saveBenchmarkCase("writer", made.id, { commit: head, inputs: { text: "7" }, grader: ANSWER_GRADER });
  const run = await (await measureOne(engine, request)).done;
  expect(run.status).toBe("finished");
  expect(run.trials.filter((t) => t.case === made.id).map((t) => t.grade)).toEqual([1]);
});

it("writes a Case as plain YAML on the branch and reads back what was written", async () => {
  const { ws, engine, base, side } = await workspace();
  await engine.deleteBenchmarkCase("writer", "forty-two");

  const grader = { type: "command" as const, setup: "true", run: "sh check.sh\necho done", timeoutSeconds: 30 };
  const added = await engine.addBenchmarkCase("writer", {
    id: "quoting",
    commit: "HEAD",
    inputs: { text: "7" },
    grader,
    reference: { patch: "--- a/x\n+++ b/x" },
  });
  const head = git(ws.dir, "rev-parse", "HEAD");
  // HEAD is pinned to the commit it names, and a patch ends its last line, or git would not apply it.
  const written = { commit: head, inputs: { text: "7" }, grader, reference: { patch: "--- a/x\n+++ b/x\n" } };
  expect(parse((await readOnBranch(ws, "writer/cases/quoting.yaml"))!)).toEqual(written);
  expect(added).toEqual({
    id: "quoting",
    ...written,
    hidden: [],
    problems: [],
    unavailable: false,
    referenceResult: "not-on-this-machine",
  });

  // The default timeout and empty inputs stay out of the file.
  await engine.saveBenchmarkCase("writer", "quoting", {
    commit: base.slice(0, 10),
    inputs: { text: "8" },
    grader: { type: "command", run: "true", timeoutSeconds: 600 },
    reference: { commit: "HEAD" },
  });
  expect(parse((await readOnBranch(ws, "writer/cases/quoting.yaml"))!)).toEqual({
    commit: base,
    inputs: { text: "8" },
    grader: { type: "command", run: "true" },
    reference: { commit: head },
  });

  // Its Grader has to fail on the untouched Case commit.
  await engine.saveBenchmarkCase("writer", "quoting", {
    commit: base,
    inputs: { text: "8" },
    grader: { type: "command", run: "test -f answer.txt" },
  });
  const run = await (await measureOne(engine, { setup: await side(), k: 1 })).done;
  expect(run.trials.map((t) => t.grade)).toEqual([1]);

  await engine.deleteBenchmarkCase("writer", "quoting");
  expect((await engine.benchmark("writer")).cases).toEqual([]);
  expect(await listOnBranch(ws, "writer/cases")).toEqual([]);
});

it("deletes a Benchmark with its Cases, and says plainly when none is there", async () => {
  const { ws, engine } = await workspace({ workflows: { writer: WRITER, other: WRITER } });

  await engine.deleteBenchmark("other");

  expect(await listOnBranch(ws, "other")).toEqual([]);
  expect((await engine.benchmarks()).map((b) => b.id)).toEqual(["writer"]);
  await expect(engine.deleteBenchmark("other")).rejects.toMatchObject({ code: "unknown-benchmark" });
});

it("refuses what a Benchmark Run would not take, and writes nothing", async () => {
  const { ws, engine, base } = await workspace();
  const good = { commit: base, inputs: { text: "1" } };
  const head = git(ws.dir, "rev-parse", "telemachus/benchmarks");

  await expect(engine.addBenchmarkCase("writer", { id: "forty-two", ...good })).rejects.toMatchObject({
    code: "benchmark-case-exists",
  });
  await expect(engine.addBenchmarkCase("writer", { id: "../out", ...good })).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  await expect(
    engine.addBenchmarkCase("writer", { id: "a", commit: "no-such-branch", inputs: { text: "1" } }),
  ).rejects.toMatchObject({ problems: ['there is no commit "no-such-branch" in this Workspace'] });
  await expect(engine.addBenchmarkCase("writer", { id: "a", inputs: { text: "1" } })).rejects.toMatchObject({
    problems: ["it declares no commit: give it one"],
  });
  await expect(
    engine.addBenchmarkCase("writer", { id: "a", commit: base, inputs: { other: "1" } }),
  ).rejects.toMatchObject({
    problems: ['Input "text" is required', 'Input "other" is not declared by the Workflow'],
  });
  await expect(
    engine.addBenchmarkCase("writer", { id: "a", ...good, grader: { type: "command", run: "" } }),
  ).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(engine.saveBenchmarkCase("writer", "a", good)).rejects.toMatchObject({
    code: "unknown-benchmark-case",
  });
  await expect(engine.benchmark("../x")).rejects.toMatchObject({ code: "unknown-workflow" });
  expect(git(ws.dir, "status", "--porcelain")).toBe("");
  expect(git(ws.dir, "rev-parse", "telemachus/benchmarks")).toBe(head);
});

it("says what is wrong with a Case instead of leaving it out", async () => {
  const { ws, engine } = await workspace();
  await onBranch(ws, {
    "writer/cases/broken.yaml": "commit: main\ngrader: [\n",
    "writer/cases/stale.yaml": `commit: "0000000000000000000000000000000000000000"\n`,
  });

  const { cases } = await engine.benchmark("writer");

  expect(cases.map((c) => c.id)).toEqual(["broken", "forty-two", "stale"]);
  expect(cases[0]).toMatchObject({ unreadable: true, problems: [expect.stringContaining("not valid YAML")] });
  expect(cases[1]!.problems).toEqual([]);
  // A commit that is not here is not a mistake: a teammate's Case may start from one not fetched yet.
  expect(cases[2]).toMatchObject({ unavailable: true });
  expect(cases[2]!.problems).toEqual(['Input "text" is required', "it has no Grader yet"]);
});

it("makes no Benchmark Case from a Trial, an unknown Run or a Run whose Run Inputs another Workflow does not take", async () => {
  const other = WRITER.replace("text", "issue");
  const { engine, side } = await workspace({ workflows: { writer: WRITER, other } });
  const benchmarkRun = await (
    await measureOne(engine, { setup: await side(), k: 1, keepTrialRepositories: true })
  ).done;

  await expect(engine.addBenchmarkCaseFromRun("writer", benchmarkRun.trials[0]!.runId!)).rejects.toMatchObject({
    code: "run-is-trial",
  });
  await expect(engine.addBenchmarkCaseFromRun("writer", "none")).rejects.toMatchObject({ code: "unknown-run" });

  const run = await engine.startRun("writer", { text: "7" });
  await run.done;
  await expect(engine.addBenchmarkCaseFromRun("other", run.id)).rejects.toMatchObject({
    code: "invalid-benchmark",
    problems: ['Input "issue" is required', 'Input "text" is not declared by the Workflow'],
  });

  // The same Run can be made a Case twice over.
  const first = await engine.addBenchmarkCaseFromRun("writer", run.id);
  expect((await engine.addBenchmarkCaseFromRun("writer", run.id)).id).toBe(`${first.id}-2`);
});

it("sets a Benchmark's Trial Confinement settings in its file, keeping the rest of it", async () => {
  const { ws, engine } = await workspace({ benchmark: "# Ours.\n" });
  const settings = { allowedHosts: ["registry.npmjs.org:443"], allowedEnv: ["NPM_TOKEN"], timeLimitMinutes: 30 };

  expect(await engine.setBenchmarkSettings("writer", settings)).toMatchObject(settings);

  expect(await readOnBranch(ws, "writer/settings.yaml")).toContain("# Ours.");
  expect(parse((await readOnBranch(ws, "writer/settings.yaml"))!)).toEqual(settings);
  const none = { allowedHosts: [], allowedEnv: [], timeLimitMinutes: 60 };
  expect(await engine.setBenchmarkSettings("writer", none)).toMatchObject(none);
  expect(parse((await readOnBranch(ws, "writer/settings.yaml"))!)).toEqual({});
});

it("refuses Trial Confinement settings that can't be, naming each, and writes nothing", async () => {
  const { ws, engine } = await workspace();
  const before = git(ws.dir, "rev-parse", "telemachus/benchmarks");

  await expect(
    engine.setBenchmarkSettings("writer", {
      allowedHosts: ["https://registry.npmjs.org"],
      allowedEnv: ["A=b"],
      timeLimitMinutes: 0,
    }),
  ).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringMatching(/allowedHosts.*allowedEnv.*timeLimitMinutes/),
  });
  expect(git(ws.dir, "rev-parse", "telemachus/benchmarks")).toBe(before);
});

it("writes and removes a Case's hidden files as it saves the Case, inside its own folder", async () => {
  const { ws, engine } = await workspace();
  const given = { inputs: { text: "7" }, grader: { type: "command" as const, run: "sh check/answer.sh" } };

  const added = await engine.addBenchmarkCase("writer", {
    id: "hidden",
    commit: "HEAD",
    ...given,
    hiddenFileChanges: { write: [{ path: "check/answer.sh", content: base64('test "$(cat answer.txt)" = 7\n') }] },
  });
  expect(added).toMatchObject({ hidden: ["check/answer.sh"], problems: [] });
  expect(await readOnBranch(ws, "writer/cases/hidden/check/answer.sh")).toContain("= 7");

  await expect(
    engine.saveBenchmarkCase("writer", "hidden", {
      commit: "HEAD",
      ...given,
      hiddenFileChanges: { write: [{ path: "../hidden.yaml", content: base64("x") }] },
    }),
  ).rejects.toMatchObject({ code: "invalid-benchmark", message: expect.stringContaining("hidden file") });

  const saved = await engine.saveBenchmarkCase("writer", "hidden", {
    commit: "HEAD",
    ...given,
    hiddenFileChanges: { remove: ["check/answer.sh"], write: [{ path: "check/other.sh", content: base64("true\n") }] },
  });
  expect(saved.hidden).toEqual(["check/other.sh"]);
  expect(await readOnBranch(ws, "writer/cases/hidden/check/answer.sh")).toBeUndefined();
});

it("gives the hash of a Workflow's Setup as the working copy has it, the one a Benchmark Run of it measures", async () => {
  const { ws, engine } = await workspace();
  const { hash } = await engine.workflowSetup("writer");

  const run = await (await measureOne(engine, { k: 1, concurrency: 1 })).done;
  expect(run.measured?.setup).toBe(hash);

  writeFileSync(join(ws.dir, ".telemachus/workflows/writer.yaml"), `${WRITER}\n# changed\n`);
  expect((await engine.workflowSetup("writer")).hash).not.toBe(hash);
  await expect(engine.workflowSetup("nobody")).rejects.toMatchObject({ code: "unknown-workflow" });
});
