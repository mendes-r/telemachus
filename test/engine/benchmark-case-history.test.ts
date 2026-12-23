import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  ANSWER_CASE,
  benchmarkWorkspace,
  commit,
  measureOne,
  WRITER,
  type CaseFiles,
} from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const FILE = ".telemachus/workflows/writer.yaml";
const measure = async (
  { engine }: Awaited<ReturnType<typeof benchmarkWorkspace>>,
  extra: { commit?: string; k?: number } = {},
) => (await measureOne(engine, { k: 1, concurrency: 1, ...extra })).done;

/** A Reference Run frozen with measurements, then two Measurements: the case's history across versions. */
it("shows one Case with its Reference Run beside every Measurement's Trials on it", async () => {
  const opened = await workspace();
  const { engine } = opened;
  const reference = await (
    await engine.startRun(
      "writer",
      { text: "7" },
      { reference: { grader: { type: "command", run: "test -f answer.txt" } } },
    )
  ).done;
  const { id } = await engine.freezeReferenceRun(reference.id, { label: "pass" });
  const first = await measure(opened, { k: 2 });
  const second = await measure(opened, { k: 2 });

  const view = await engine.benchmarkCase("writer", id);

  expect(view.case.referenceRun).toMatchObject({ grade: 1, label: "pass" });
  expect(view.runs.map((r) => r.id)).toEqual([second.id, first.id]);
  expect(view.runs[0]!.trials).toEqual([
    expect.objectContaining({ number: 1, status: "graded", grade: 1 }),
    expect.objectContaining({ number: 2, status: "graded", grade: 1 }),
  ]);
  expect(view.runs[0]).toMatchObject({ status: "finished" });
  expect(view.runs[0]!.changed).toBeUndefined();
  // Another Case's Trials are not in it, and the Reference Run is not a Trial.
  expect((await engine.benchmarkCase("writer", id)).runs.flatMap((r) => r.trials)).toHaveLength(4);
  // The Reference Run's numbers never enter a Comparison: it pairs the Trials only.
  const { comparison } = await engine.compareMeasurements({ baseline: first.id, candidate: second.id });
  expect(JSON.stringify(comparison)).not.toContain(reference.id);
  await expect(engine.benchmarkCase("writer", "nope")).rejects.toMatchObject({ code: "unknown-benchmark-case" });
});

it("marks the Measurements made before the criteria changed, which a Comparison leaves out of that Case", async () => {
  const opened = await workspace();
  const { engine } = opened;
  const before = await measure(opened);

  await engine.setBenchmarkCaseCriteria("writer", "forty-two", { type: "command", run: "test -f answer.txt" });
  const after = await measure(opened);

  const view = await engine.benchmarkCase("writer", "forty-two");
  expect(view.runs.map((r) => [r.id, r.changed])).toEqual([
    [after.id, undefined],
    [before.id, "grader"],
  ]);
  const { excluded } = await engine.compareMeasurements({ baseline: before.id, candidate: after.id });
  expect(excluded).toEqual([{ case: "forty-two", reason: "grader-changed" }]);
});

it("removes a Case from the branch and from later Measurements", async () => {
  const other: CaseFiles = { ...ANSWER_CASE };
  const opened = await workspace({ cases: { a: ANSWER_CASE, b: other } });
  const { engine } = opened;
  await engine.deleteBenchmarkCase("writer", "a");

  const run = await measure(opened);

  expect([...new Set(run.trials.map((t) => t.case))]).toEqual(["b"]);
  expect((await engine.benchmark("writer")).cases.map((c) => c.id)).toEqual(["b"]);
  await expect(engine.benchmarkCase("writer", "a")).rejects.toMatchObject({ code: "unknown-benchmark-case" });
});

const WITH_EXTRA = WRITER.replace("inputs:", "inputs:\n  - { name: extra, type: string, required: false }");
const GIVES_EXTRA: CaseFiles = {
  ...ANSWER_CASE,
  yaml: ANSWER_CASE.yaml.replace('{ text: "42" }', '{ text: "42", extra: "x" }'),
};

it("lists a Case whose Run Inputs do not fit the Setup as excluded, and measures the others", async () => {
  const opened = await workspace({ cases: { plain: ANSWER_CASE, extra: GIVES_EXTRA } });
  const { ws, engine } = opened;
  const declares = commit(ws, { [FILE]: WITH_EXTRA });
  writeFileSync(join(ws.dir, FILE), WRITER);

  const check = await engine.checkGraders("writer", { setup: { workflowId: "writer" } });
  const fits = await measure(opened, { commit: declares });
  const run = await measure(opened);

  expect(check.mismatches).toEqual([]);
  expect(check.excluded).toEqual([{ case: "extra", problems: ['Input "extra" is not declared by the Workflow'] }]);
  expect([...new Set(fits.trials.map((t) => t.case))].sort()).toEqual(["extra", "plain"]);
  expect(fits.excluded).toBeUndefined();
  expect([...new Set(run.trials.map((t) => t.case))]).toEqual(["plain"]);
  expect(run.excluded).toEqual([{ case: "extra", problems: ['Input "extra" is not declared by the Workflow'] }]);
  const view = await engine.benchmarkCase("writer", "extra");
  expect(view.runs.map((r) => [r.id, r.trials.length, r.excluded])).toEqual([
    [run.id, 0, ['Input "extra" is not declared by the Workflow']],
    [fits.id, 1, undefined],
  ]);
});

it("refuses a Measurement that no Case fits, saying why for each", async () => {
  const opened = await workspace({ cases: { extra: GIVES_EXTRA } });

  await expect(measureOne(opened.engine, { k: 1 })).rejects.toMatchObject({
    code: "incompatible-measurement",
    problems: [expect.stringContaining('Benchmark Case "extra"')],
  });
});

it("keeps a Benchmark through a rename of its Workflow, and asks before a deleted Workflow takes it along", async () => {
  const { ws, engine } = await workspace();
  const named = WRITER.replace("name: Writer", "name: Better writer");
  writeFileSync(join(ws.dir, FILE), named);
  expect((await engine.workflows()).find((w) => w.id === "writer")?.workflow?.name).toBe("Better writer");
  expect((await engine.benchmark("writer")).cases.map((c) => c.id)).toEqual(["forty-two"]);

  await expect(engine.deleteWorkflow("writer")).rejects.toMatchObject({ code: "workflow-has-benchmark" });
  expect((await engine.workflows()).map((w) => w.id)).toContain("writer");

  await engine.deleteWorkflow("writer", { benchmark: "keep" });
  expect((await engine.workflows()).map((w) => w.id)).not.toContain("writer");
  expect((await engine.benchmarks()).map((b) => b.id)).toEqual(["writer"]);
});

it("deletes a Workflow with its Benchmark when asked to", async () => {
  const { engine } = await workspace({ workflows: { writer: WRITER, other: WRITER } });

  await engine.deleteWorkflow("other", { benchmark: "delete" });

  expect((await engine.benchmarks()).map((b) => b.id)).toEqual(["writer"]);
  expect((await engine.workflows()).map((w) => w.id)).toEqual(["writer"]);
});

it("deletes a Workflow with no Benchmark without asking", async () => {
  const { engine } = await workspace({ workflows: { writer: WRITER } });
  await engine.deleteBenchmark("writer");

  await engine.deleteWorkflow("writer");

  expect((await engine.workflows()).map((w) => w.id)).toEqual([]);
});
