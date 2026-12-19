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

it("changes the criteria of a frozen Case and nothing else of its file", async () => {
  const { ws, engine, base } = await workspace();
  const run = await (
    await engine.startRun("writer", { text: "7" }, { reference: { grader: { type: "command", run: "true" } } })
  ).done;
  const { id } = await engine.freezeReferenceRun(run.id, { label: "pass" });
  const before = parse((await readOnBranch(ws, `writer/cases/${id}.yaml`))!);

  // The default timeout stays out of the file.
  const changed = await engine.setBenchmarkCaseCriteria("writer", id, {
    type: "command",
    run: "test -f answer.txt",
    timeoutSeconds: 600,
  });

  expect(changed.grader).toEqual({ type: "command", run: "test -f answer.txt", timeoutSeconds: 600 });
  expect(parse((await readOnBranch(ws, `writer/cases/${id}.yaml`))!)).toEqual({
    ...before,
    grader: { type: "command", run: "test -f answer.txt" },
  });
  // The Benchmark Run still takes it.
  expect(before.commit).toBe(base);
  await engine.deleteBenchmarkCase("writer", id);
  expect(await listOnBranch(ws, "writer/cases")).toEqual([
    "writer/cases/forty-two.yaml",
    "writer/cases/forty-two/check/answer.sh",
  ]);
});

it("deletes a Benchmark with its Cases, and says plainly when none is there", async () => {
  const { ws, engine } = await workspace({ workflows: { writer: WRITER, other: WRITER } });

  await engine.deleteBenchmark("other");

  expect(await listOnBranch(ws, "other")).toEqual([]);
  expect((await engine.benchmarks()).map((b) => b.id)).toEqual(["writer"]);
  await expect(engine.deleteBenchmark("other")).rejects.toMatchObject({ code: "unknown-benchmark" });
});

it("refuses criteria that are no Grader, and a Case that is not there, and writes nothing", async () => {
  const { ws, engine } = await workspace();
  const head = git(ws.dir, "rev-parse", "telemachus/benchmarks");

  await expect(
    engine.setBenchmarkCaseCriteria("writer", "forty-two", { type: "command", run: "" }),
  ).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(engine.setBenchmarkCaseCriteria("writer", "a", { type: "command", run: "true" })).rejects.toMatchObject({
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

it("gives the hash of a Workflow's Setup as the working copy has it, the one a Benchmark Run of it measures", async () => {
  const { ws, engine } = await workspace();
  const { hash } = await engine.workflowSetup("writer");

  const run = await (await measureOne(engine, { k: 1, concurrency: 1 })).done;
  expect(run.measured?.setup).toBe(hash);

  writeFileSync(join(ws.dir, ".telemachus/workflows/writer.yaml"), `${WRITER}\n# changed\n`);
  expect((await engine.workflowSetup("writer")).hash).not.toBe(hash);
  await expect(engine.workflowSetup("nobody")).rejects.toMatchObject({ code: "unknown-workflow" });
});
