import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it, vi } from "vitest";
import {
  BENCHMARK,
  benchmarkWorkspace,
  labelFiles,
  toolCall,
  WRITER,
  writesAnswer,
  type BenchmarkSetup,
} from "../support/benchmark-fixture.js";
import { fakeClock } from "../support/fake-clock.js";
import { FakeHost } from "../support/fake-host.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

const PROFILES = `
profiles:
  - { name: Grading, provider: anthropic, model: m-judge }
`;

const RUBRIC = "answer.txt holds the number asked for.";

const judgedCase = (scale = "pass-fail") => ({
  yaml: `inputs: { text: "42" }\ngrader: { type: judge, scale: ${scale}, rubric: "${RUBRIC}" }\n`,
});

/** A Benchmark judged by the "Grading" Model Profile, fully calibrated, whose model answers from `judge`. */
async function judged(judge: ScriptItem[], setup: BenchmarkSetup = {}) {
  const judgeModel = new ScriptedChatModel(judge);
  const profiles = setup.files?.[".telemachus/model-profiles.yaml"] ?? PROFILES;
  const provider = /provider: ([\w-]+)/.exec(profiles)![1]!;
  opened = await benchmarkWorkspace({
    benchmark: `${BENCHMARK}judges: [Grading]\n`,
    cases: { "forty-two": judgedCase() },
    ...setup,
    files: { ".telemachus/model-profiles.yaml": profiles, ...labelFiles(undefined, { provider }) },
    options: {
      chatModelFactory: (spec) => (spec.model === "m-judge" ? judgeModel : new ScriptedChatModel(writesAnswer())),
      pricing: { "m-judge": { inputPerMTok: 1_000_000, outputPerMTok: 1_000_000 } },
      ...setup.options,
    },
  });
  return { ...opened, judge: judgeModel };
}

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

const answers = (args: Record<string, unknown>, tokens = 0) => {
  const message = toolCall("extract", args);
  if (tokens) message.usage_metadata = { input_tokens: tokens, output_tokens: tokens, total_tokens: tokens * 2 };
  return message;
};
const passes = (reasoning = "It holds 42.") => answers({ reasoning, verdict: "pass" });
const shownTo = (messages: BaseMessage[]) => messages.map((m) => String(m.content)).join("\n");

it("grades a Trial pass or fail by the judge, and keeps its reasoning", async () => {
  const made = await judged([passes(), answers({ reasoning: "It is missing.", verdict: "fail" })]);

  const run = await benchmarked(made);

  expect(run.status).toBe("finished");
  expect(run.trials.map((t) => t.grade)).toEqual([1, 0]);
  expect(run.judges).toEqual([{ profile: "Grading", provider: "anthropic", model: "m-judge" }]);
  expect(run.trials[1]!.judgements).toEqual([
    {
      judge: run.judges![0],
      grade: 0,
      reasoning: "It is missing.",
      cost: { costUsd: 0, estimatedCostUsd: 0, credits: 0 },
    },
  ]);
});

it("takes a score from 0 to 1, and refuses one outside it", async () => {
  const made = await judged(
    [
      answers({ reasoning: "Mostly.", score: 7 }),
      answers({ reasoning: "Mostly.", score: 0.7 }),
      answers({ reasoning: "Half.", score: 0.5 }),
    ],
    { cases: { scored: judgedCase("score") } },
  );

  const run = await benchmarked(made);

  expect(run.trials.map((t) => t.grade)).toEqual([0.7, 0.5]);
});

it("shows the judge the rubric, the diff, the changed files and the Output, and nothing of the transcript", async () => {
  const made = await judged([passes(), passes()]);

  const run = await benchmarked(made);

  const [first, second] = made.judge.calls;
  const shown = shownTo(first!.messages);
  expect(shown).toContain(RUBRIC);
  expect(shown).toContain("+++ b/answer.txt");
  expect(shown).toContain("File answer.txt (added):\n42");
  expect(shown).toContain("done"); // The Output of the Step the Trial ended on.
  expect(shown).not.toContain("Write the file.");
  expect(shown).not.toContain("write_file");
  expect(first!.tools).toEqual(["extract"]);
  expect(second!.messages).toHaveLength(first!.messages.length);
  // What it was shown is kept, to be labelled later.
  expect(shownTo(first!.messages)).toContain(run.trials[0]!.judgeShown!);
});

const writerOn = (provider: string) =>
  WRITER.replace("model: { name: m }", `model: { provider: ${provider}, name: m }`);
const profile = (provider: string) => `profiles:\n  - { name: Grading, provider: ${provider}, model: m-judge }\n`;
const KEYS = { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k", AZURE_OPENAI_API_KEY: "k" };

async function sidesOn(judge: string, candidate = "openai") {
  const made = await judged([passes(), passes()], {
    workflows: { writer: writerOn("anthropic"), other: writerOn(candidate) },
    files: { ".telemachus/model-profiles.yaml": profile(judge) },
    options: { env: KEYS },
  });
  const sides = { baseline: await made.side("writer"), candidate: await made.side("other") };
  return { ...made, sides };
}

it("refuses a judge from a provider that only one side uses, naming the judge and the side", async () => {
  const made = await sidesOn("openai");

  await expect(made.engine.startBenchmarkRun({ benchmark: "answers", ...made.sides, k: 1 })).rejects.toMatchObject({
    code: "biased-judge",
    message: 'Nothing was run. Judge "Grading" is from openai, a Provider that only the candidate uses',
  });
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
  expect((await made.engine.checkGraders("answers", made.sides)).mismatches).toEqual([
    'Judge "Grading" is from openai, a Provider that only the candidate uses',
  ]);
});

it("allows a judge from a provider that neither side uses", async () => {
  const made = await sidesOn("azure-openai", "anthropic");

  const run = await (await made.engine.startBenchmarkRun({ benchmark: "answers", ...made.sides, k: 1 })).done;

  expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);
});

it("allows a judge from a provider that both sides use", async () => {
  const made = await sidesOn("anthropic", "anthropic");

  expect((await made.engine.checkGraders("answers", made.sides)).mismatches).toEqual([]);
});

const broken: ScriptItem = () => {
  throw new Error("503 overloaded");
};

it("asks again after a judge call fails, and counts the Trial once", async () => {
  const made = await judged([broken, passes(), passes()]);

  const run = await benchmarked(made);

  expect(run.trials.map((t) => [t.status, t.grade, t.retried])).toEqual([
    ["graded", 1, undefined],
    ["graded", 1, undefined],
  ]);
});

it("leaves a Trial without a grade when the judge fails twice, without running the Trial again", async () => {
  const made = await judged([broken, broken, passes()]);

  const run = await benchmarked(made);

  expect(run.status).toBe("finished");
  expect(run.trials[0]).toMatchObject({
    status: "ungraded",
    errorKind: "judge",
    error: "503 overloaded",
    judgements: [{ error: "503 overloaded" }],
  });
  expect(run.trials[0]!.diff).toContain("answer.txt");
  expect(run.trials[0]!.retried).toBeUndefined();
  expect(run.trials[0]!.grade).toBeUndefined();
  expect(run.trials[1]!.grade).toBe(1);
  expect(run.validityNotes).toContain("1 Trial has no grade: the judge could not be asked.");
});

it("takes a judge that never answers in the form for a failed call", async () => {
  const prose = new AIMessage("Looks good to me.");
  const made = await judged([prose, prose, prose, prose, prose, prose, passes()]);

  const run = await benchmarked(made);

  expect(run.trials[0]).toMatchObject({ status: "ungraded", error: "The judge gave no grade in the form asked for" });
});

it("counts what the judge spends apart from the Trials, every attempt, and against the budget", async () => {
  const notYet = answers({ reasoning: "Hm." }, 1);
  const made = await judged([notYet, answers({ reasoning: "Yes.", verdict: "pass" }, 2)], {
    options: {
      pricing: { m: { inputPerMTok: 0, outputPerMTok: 0 }, "m-judge": { inputPerMTok: 1e6, outputPerMTok: 1e6 } },
    },
  });

  const run = await benchmarked(made, { budget: 5 });

  // At 1 USD a token in and out: 2 for the answer that lacked a grade, 4 for the one that had it.
  expect(run.trials[0]!.judgements![0]!.cost).toEqual({ costUsd: 6, estimatedCostUsd: 0, credits: 0 });
  expect(run.trials[0]!.measurements!.total.costUsd).toBe(0);
  expect(run.spentUsd).toBe(6);
  expect(run.stopped).toBe("budget");
  expect(run.trials[1]!.status).toBe("not-run");
});

it("refuses a budget when what the judge spends can't be counted", async () => {
  const made = await judged([], { options: { pricing: { m: { inputPerMTok: 1, outputPerMTok: 1 } } } });

  await expect(benchmarked(made, { budget: 5 })).rejects.toMatchObject({
    code: "unenforceable-budget",
    problems: ['judge "Grading": the cost of m-judge on anthropic is not known in USD'],
  });
});

it("leaves out the judge's cost when it has no price, rather than saying it was nothing", async () => {
  const made = await judged([passes(), passes()], { options: { pricing: {} } });

  const run = await benchmarked(made);

  expect(run.trials[0]!.judgements![0]!.cost).toBeUndefined();
});

it("waits out a judge's subscription limit and asks the judge again, without running the Trial again", async () => {
  const host = new FakeHost([
    { limit: { reason: "Five-hour limit", resetsAt: "2026-01-01T01:00:00.000Z" } },
    { calls: [{ name: "extract", args: { reasoning: "Yes.", verdict: "pass" } }] },
    { calls: [{ name: "extract", args: { reasoning: "Yes.", verdict: "pass" } }] },
  ]);
  const clock = fakeClock("2026-01-01T00:00:00.000Z");
  const made = await judged([], {
    files: { ".telemachus/model-profiles.yaml": profile("claude-code") },
    workflows: { writer: WRITER },
    options: { hosts: { "claude-code": host }, clock },
  });

  const side = await made.side();
  // One Trial at once: none is running, against its time limit, while the clock is moved.
  const handle = await made.engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: side,
    candidate: side,
    k: 1,
    concurrency: 1,
  });
  await vi.waitFor(
    async () =>
      expect((await made.engine.getBenchmarkRun(handle.id))!.pause).toMatchObject({ reason: "Five-hour limit" }),
    { timeout: 15_000 },
  );
  clock.advance(3_600_000);
  const run = await handle.done;

  expect(run.trials.map((t) => [t.grade, t.interrupted, t.retried])).toEqual([
    [1, undefined, undefined],
    [1, undefined, undefined],
  ]);
});

it("keeps what a Trial did when stopped while its judge waits for a limit, without a grade", async () => {
  const host = new FakeHost([{ limit: { reason: "Weekly limit" } }]);
  const clock = fakeClock();
  const made = await judged([], {
    files: { ".telemachus/model-profiles.yaml": profile("claude-code") },
    options: { hosts: { "claude-code": host }, clock },
  });

  const side = await made.side();
  const handle = await made.engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: side,
    candidate: side,
    k: 1,
    concurrency: 1,
  });
  await vi.waitFor(async () => expect((await made.engine.getBenchmarkRun(handle.id))!.pause).toBeDefined(), {
    timeout: 15_000,
  });
  await made.engine.stopBenchmarkRun(handle.id);
  const run = await handle.done;

  expect(run.trials.map((t) => [t.status, t.errorKind])).toEqual([
    ["ungraded", "judge"],
    ["not-run", undefined],
  ]);
  expect(run.trials[0]!.error).toBe("Stopped at a subscription limit: Weekly limit");
});

it("is refused while the judge's Model Profile is not committed", async () => {
  const made = await judged([]);
  made.ws.write({ ".telemachus/model-profiles.yaml": PROFILES.replace("m-judge", "m-other") });

  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "uncommitted-benchmark",
    problems: ['the judge\'s Model Profile "Grading" has uncommitted changes'],
  });
});

it("is refused when the Benchmark names no judge, or one that is not a Model Profile", async () => {
  const none = await judged([], { benchmark: BENCHMARK });
  await expect(benchmarked(none)).rejects.toMatchObject({
    code: "invalid-benchmark",
    problems: ["its Benchmark names no judge"],
  });
  expect((await none.engine.benchmark("answers")).cases[0]!.problems).toEqual(["its Benchmark names no judge"]);

  await none.engine.close();
  none.ws.cleanup();
  const unknown = await judged([], { benchmark: `${BENCHMARK}judges: [Nobody]\n` });
  await expect(benchmarked(unknown)).rejects.toMatchObject({
    problems: ['there is no Model Profile "Nobody" for its judge'],
  });
});

it("names the Benchmark's judge as asked, keeping the rest of the file", async () => {
  const made = await judged([], { benchmark: `# Ours.\n${BENCHMARK}` });

  await expect(made.engine.setBenchmarkJudges("answers", ["Nobody"])).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  await expect(made.engine.setBenchmarkJudges("answers", ["Grading", "Grading"])).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  const draft = await made.engine.setBenchmarkJudges("answers", ["grading"]);

  expect(draft.judges).toEqual(["Grading"]);
  expect(draft.cases[0]!.problems).toEqual([]);
  const file = readFileSync(join(made.ws.dir, ".telemachus/benchmarks/answers/benchmark.yaml"), "utf8");
  expect(file).toContain("# Ours.");
  expect(file).toContain("judges:");
});

it("tries no Judge Grader in the Grader check", async () => {
  const made = await judged([passes(), passes()]);

  expect((await made.engine.checkGraders("answers")).cases).toEqual([
    { case: "forty-two", referenced: false, unchecked: true, problems: [] },
  ]);
  const run = await benchmarked(made);
  expect(run.unreferenced).toEqual([]);
});

it("cuts what is too long for the judge and says so, and follows no link the Trial made", async () => {
  const shelled = WRITER.replace("files: { write: true }", "shell: true");
  const writes: ScriptItem[] = [
    toolCall("run_command", {
      command:
        "printf 'x%.0s' $(seq 1 30000) > long.txt; printf 'SECRET' > ../secret; ln -s ../secret link; printf '\\000' > blob.bin",
    }),
    new AIMessage("done"),
  ];
  const judgeModel = new ScriptedChatModel([passes(), passes()]);
  const made = await judged([], {
    workflows: { writer: shelled },
    options: {
      chatModelFactory: (spec) => (spec.model === "m-judge" ? judgeModel : new ScriptedChatModel([...writes])),
    },
  });

  await benchmarked(made);

  const shown = shownTo(judgeModel.calls[0]!.messages);
  expect(shown).toContain("[Truncated: only the first 20000 of 30000 characters of long.txt are shown.]");
  expect(shown).toContain("File link (added):\nA symbolic link to ../secret");
  expect(shown).toContain("File blob.bin (added):\n[Not shown: a binary file of 1 bytes.]");
  expect(shown).not.toContain("SECRET");
});

it("doesn't ask the judge of a Trial whose changes can't be read, and leaves it without a grade", async () => {
  const BREAKER = `${WRITER.trimEnd()}\n    shell: true\n`;
  const made = await judged([passes(), passes()], {
    workflows: { writer: BREAKER },
    options: {
      chatModelFactory: (spec) => {
        if (spec.model === "m-judge") throw new Error("the judge was asked");
        // Leaves a file git can't read.
        const breaks = toolCall("run_command", { command: "echo x > locked && chmod 000 locked" });
        const writes = toolCall("write_file", { path: "answer.txt", content: "42" });
        return new ScriptedChatModel([breaks, writes, new AIMessage("done")]);
      },
    },
  });

  const run = await benchmarked(made);

  expect(run.status).toBe("finished");
  for (const trial of run.trials) {
    expect(trial).toMatchObject({ status: "ungraded", errorKind: "unreadable" });
    expect(trial.error).toContain("its changes could not be read");
    expect(trial.error).toContain("Permission denied");
    expect(trial.grade).toBeUndefined();
    expect(trial.judgements).toBeUndefined();
    expect(trial.judgeShown).toBeUndefined();
    // It is not the infrastructure's doing: the Trial is not run again.
    expect(trial.retried).toBeUndefined();
  }
  expect(run.validityNotes).toContain(
    "2 Trials have no grade: their changes could not be read, so no judge was asked.",
  );
});
