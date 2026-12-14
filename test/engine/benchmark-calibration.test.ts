import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import {
  BENCHMARK,
  benchmarkWorkspace,
  commit,
  labelFiles,
  toolCall,
  writesAnswer,
  type BenchmarkSetup,
} from "../support/benchmark-fixture.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

const PROFILES = "profiles:\n  - { name: Grading, provider: anthropic, model: m-judge }\n";
const JUDGED = `${BENCHMARK}judges: [Grading]\n`;
const LABELS = ".telemachus/benchmarks/answers/labels";

const judgedCase = (scale = "pass-fail") => ({
  yaml: `inputs: { text: "42" }\ngrader: { type: judge, scale: ${scale}, rubric: It holds the number. }\n`,
});

/** A Benchmark with a Judge Grader, whose judge passes every Trial. */
async function judged(setup: BenchmarkSetup = {}, verdict: Record<string, unknown> = { verdict: "pass" }) {
  const judge = new ScriptedChatModel(
    Array.from({ length: 20 }, () => toolCall("extract", { reasoning: "Fine.", ...verdict })),
  );
  opened = await benchmarkWorkspace({
    benchmark: JUDGED,
    files: { ".telemachus/model-profiles.yaml": PROFILES },
    cases: { "forty-two": judgedCase() },
    ...setup,
    options: {
      chatModelFactory: (spec) => (spec.model === "m-judge" ? judge : new ScriptedChatModel(writesAnswer())),
      ...setup.options,
    },
  });
  return { ...opened, judge };
}

/** The same, with Calibration Labels committed in the Benchmark. */
const labelled = (table: [number, number, number, number], setup: BenchmarkSetup = {}) =>
  judged({ files: { ".telemachus/model-profiles.yaml": PROFILES, ...labelFiles(table) }, ...setup });

async function benchmarked(made: Opened, more: Record<string, unknown> = {}) {
  const side = await made.side();
  const handle = await made.engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: side,
    candidate: side,
    k: 1,
    concurrency: 1,
    ...more,
  });
  return handle.done;
}

const firstTrial = { case: "forty-two", side: "baseline" as const, number: 1 };
const labelsOf = (dir: string) =>
  readdirSync(join(dir, LABELS)).map(
    (file) => parse(readFileSync(join(dir, LABELS, file), "utf8")) as Record<string, unknown>,
  );

it("runs to collect results to label while the judge is not calibrated, and gives no verdict", async () => {
  const made = await judged();

  const run = await benchmarked(made, { collectLabels: true });

  expect(run.status).toBe("finished");
  expect(run.trials.map((t) => [t.grade, t.judgeScale])).toEqual([
    [1, "pass-fail"],
    [1, "pass-fail"],
  ]);
  expect(run.collectingLabels).toBe(true);
  expect(run.comparison).toBeUndefined();
  expect(run.validityNotes).toContain("Made to collect results to label: it gives no verdict.");
});

it("writes a label into the Benchmark, with a copy of what the judge was shown and what it made of it", async () => {
  const made = await judged();
  const run = await benchmarked(made, { collectLabels: true });

  const calibration = await made.engine.labelTrial(run.id, firstTrial, "fail");

  expect(labelsOf(made.ws.dir)).toEqual([
    {
      case: "forty-two",
      label: "fail",
      judged: [{ provider: "anthropic", model: "m-judge", grade: 1 }],
      shown: run.trials[0]!.judgeShown,
    },
  ]);
  expect(calibration).toMatchObject({ passes: 0, fails: 1, judges: [{ labels: 1, trust: "refused" }] });
  expect(await made.engine.calibration("answers")).toEqual(calibration);
  // Nothing is committed for the Designer.
  expect((await made.engine.benchmarks())[0]!.uncommitted).toHaveLength(1);
});

it("keeps one label per result, so labelling it again changes it", async () => {
  const made = await judged();
  const run = await benchmarked(made, { collectLabels: true });

  await made.engine.labelTrial(run.id, firstTrial, "fail");
  // Both sides wrote the same, so the candidate's Trial is the same result.
  const calibration = await made.engine.labelTrial(run.id, { ...firstTrial, side: "candidate" }, "pass");

  expect(calibration).toMatchObject({ passes: 1, fails: 0 });
  expect(labelsOf(made.ws.dir).map((l) => l["label"])).toEqual(["pass"]);
});

it("takes a score for a judge that scores, and refuses a label of the wrong kind", async () => {
  const made = await judged({ cases: { "forty-two": judgedCase("score") } }, { score: 0.8 });
  const run = await benchmarked(made, { collectLabels: true });

  await made.engine.labelTrial(run.id, firstTrial, 0.3);
  expect(labelsOf(made.ws.dir)[0]).toMatchObject({ label: 0.3, judged: [{ grade: 0.8 }] });
  await expect(made.engine.labelTrial(run.id, firstTrial, 7)).rejects.toMatchObject({
    code: "invalid-calibration-label",
  });
});

it("refuses to label what no judge was shown", async () => {
  const made = await judged();
  const run = await benchmarked(made, { collectLabels: true });

  await expect(made.engine.labelTrial("none", firstTrial, "pass")).rejects.toMatchObject({
    code: "unknown-benchmark-run",
  });
  await expect(made.engine.labelTrial(run.id, { ...firstTrial, number: 9 }, "pass")).rejects.toMatchObject({
    code: "invalid-calibration-label",
  });
  await expect(made.engine.labelTrial(run.id, firstTrial, 0.5)).rejects.toMatchObject({
    code: "invalid-calibration-label",
  });
});

it("is refused with fewer than 30 labels, before anything is spent", async () => {
  const made = await labelled([15, 0, 0, 14]);

  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "uncalibrated-judge",
    problems: ['judge "Grading" rests on 29 Calibration Labels, and needs at least 30'],
  });
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
  expect(made.judge.calls).toEqual([]);
  const check = await made.engine.checkGraders("answers");
  expect(check.calibration).toMatchObject({ judges: [{ labels: 29, trust: "refused" }] });
});

it("is refused below κ 0.4", async () => {
  const made = await labelled([10, 10, 10, 10]);

  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "uncalibrated-judge",
    problems: ['judge "Grading" agrees with your labels at κ = 0.00, below 0.4'],
  });
});

it("runs on a judge not yet fully calibrated, and records and says the state it ran under", async () => {
  const made = await labelled([20, 5, 10, 15]);

  const run = await benchmarked(made);

  expect(run.comparison).toBeDefined();
  expect(run.calibration).toMatchObject({ passes: 25, fails: 25, judges: [{ labels: 50, trust: "partial" }] });
  expect(run.validityNotes).toContain("Judge not yet fully calibrated (50 labels, κ = 0.40).");
});

it("says nothing against a judge trusted from 100 labels with κ 0.6", async () => {
  const made = await labelled([40, 10, 10, 40]);

  const run = await benchmarked(made);

  expect(run.calibration!.judges[0]!.trust).toBe("full");
  expect(run.validityNotes!.join(" ")).not.toMatch(/calibrated/);
});

it("goes by thresholds the Benchmark raises", async () => {
  const made = await labelled([20, 0, 0, 20], { benchmark: `${JUDGED}calibration: { minLabels: 41 }\n` });

  await expect(benchmarked(made)).rejects.toMatchObject({
    problems: ['judge "Grading" rests on 40 Calibration Labels, and needs at least 41'],
  });
});

it("refuses thresholds lowered below the defaults", async () => {
  const made = await labelled([20, 0, 0, 20], {
    benchmark: `${JUDGED}calibration: { minLabels: 20, minKappa: 0.3, trustedLabels: 99, trustedKappa: 0.5 }\n`,
  });

  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "invalid-benchmark",
    problems: [
      "calibration.minLabels: can be raised above 30, never lowered",
      "calibration.minKappa: can be raised above 0.4, never lowered",
      "calibration.trustedLabels: can be raised above 100, never lowered",
      "calibration.trustedKappa: can be raised above 0.6, never lowered",
    ],
  });
});

it("counts only committed labels, and refuses to start while one is not committed", async () => {
  const made = await labelled([20, 0, 0, 20]);
  made.ws.write({ [`${LABELS}/extra.yaml`]: "case: forty-two\nlabel: pass\nshown: another\n" });

  await expect(benchmarked(made)).rejects.toMatchObject({ code: "uncommitted-benchmark" });
  commit(made.ws, {}, "labels");
  // A label without a grade of this judge's counts as a label, and not for its κ.
  expect((await benchmarked(made)).calibration).toMatchObject({ passes: 21, fails: 20, judges: [{ labels: 40 }] });
});

it("names the label file it can't read", async () => {
  const made = await labelled([20, 0, 0, 20]);
  commit(made.ws, { [`${LABELS}/broken.yaml`]: "case: forty-two\n" });

  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining(`${LABELS}/broken.yaml`),
  });
});
