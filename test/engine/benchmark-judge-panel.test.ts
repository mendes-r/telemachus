import { afterEach, expect, it } from "vitest";
import {
  BENCHMARK,
  benchmarkWorkspace,
  toolCall,
  WRITER,
  writesAnswer,
  type BenchmarkSetup,
} from "../support/benchmark-fixture.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";
import { splitTrials } from "../../src/engine/judge-panel.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

/** Each judge by its Model Profile name, with its Provider. */
const THREE = { Ann: "anthropic", Otto: "openai", Zoe: "azure-openai" };
const KEYS = { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k", AZURE_OPENAI_API_KEY: "k" };

const modelOf = (name: string) => `m-${name.toLowerCase()}`;
const profilesOf = (judges: Record<string, string>) =>
  `profiles:\n${Object.entries(judges)
    .map(([name, provider]) => `  - { name: ${name}, provider: ${provider}, model: ${modelOf(name)} }\n`)
    .join("")}`;

const judgedCase = (scale = "pass-fail") => ({
  yaml: `inputs: { text: "42" }\ngrader: { type: judge, scale: ${scale}, rubric: It holds the number. }\n`,
});

/** A member's answers in turn: a verdict, a score, or a call that breaks. */
type Vote = "pass" | "fail" | "broken" | number;

const answer = (vote: Vote): ScriptItem =>
  vote === "broken"
    ? () => {
        throw new Error("503 overloaded");
      }
    : toolCall("extract", {
        reasoning: `Because ${vote}.`,
        ...(typeof vote === "number" ? { score: vote } : { verdict: vote }),
      });

interface Panel {
  judges?: Record<string, string>;
  /** What each member answers, Trial after Trial. */
  votes?: Record<string, Vote[]>;
  files?: Record<string, string>;
}

/** A Benchmark judged by a Judge Panel, to be run to collect results to label unless labels are given. */
async function panel({ judges = THREE, votes = {}, files = {} }: Panel = {}, setup: BenchmarkSetup = {}) {
  const models = new Map(
    Object.keys(judges).map((name) => [modelOf(name), new ScriptedChatModel((votes[name] ?? []).map(answer))]),
  );
  opened = await benchmarkWorkspace({
    benchmark: `${BENCHMARK}judges: [${Object.keys(judges).join(", ")}]\n`,
    cases: { "forty-two": judgedCase() },
    ...setup,
    files: { ".telemachus/model-profiles.yaml": profilesOf(judges), ...files },
    options: {
      env: KEYS,
      chatModelFactory: (spec) => models.get(spec.model) ?? new ScriptedChatModel(writesAnswer()),
      ...setup.options,
    },
  });
  return { ...opened, judgeModels: models };
}

async function benchmarked(made: Opened, more: Record<string, unknown> = {}) {
  const side = await made.side();
  const handle = await made.engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: side,
    candidate: side,
    k: 1,
    concurrency: 1,
    collectLabels: true,
    ...more,
  });
  return handle.done;
}

it("grades pass or fail by the majority, and keeps every member's grade and reasoning", async () => {
  const made = await panel({
    votes: { Ann: ["pass", "fail"], Otto: ["pass", "pass"], Zoe: ["fail", "fail"] },
  });

  const run = await benchmarked(made);

  expect(run.trials.map((t) => t.grade)).toEqual([1, 0]);
  expect(run.judges!.map((j) => j.profile)).toEqual(["Ann", "Otto", "Zoe"]);
  expect(run.trials[0]!.judgements!.map((j) => [j.judge.profile, j.grade, j.reasoning])).toEqual([
    ["Ann", 1, "Because pass."],
    ["Otto", 1, "Because pass."],
    ["Zoe", 0, "Because fail."],
  ]);
});

const FOUR = { ...THREE, Cleo: "anthropic" };

it("fails a Trial on which pass and fail tie", async () => {
  const made = await panel({
    judges: FOUR,
    votes: { Ann: ["pass", "pass"], Otto: ["pass", "pass"], Zoe: ["fail", "fail"], Cleo: ["fail", "pass"] },
  });

  const run = await benchmarked(made);

  expect(run.trials.map((t) => t.grade)).toEqual([0, 1]);
});

it("grades a score by the mean, the same whichever member gave which", async () => {
  const made = await panel(
    { votes: { Ann: [0.1, 0.3], Otto: [0.2, 0.2], Zoe: [0.3, 0.1] } },
    { cases: { "forty-two": judgedCase("score") } },
  );

  const run = await benchmarked(made);

  expect(run.trials.map((t) => t.grade)).toEqual([0.2, 0.2]);
});

it("gives a Trial no grade when a member can't be asked, and keeps what the others said", async () => {
  const made = await panel({
    votes: { Ann: ["pass", "pass"], Otto: ["broken", "broken", "pass"], Zoe: ["pass", "pass"] },
  });

  const run = await benchmarked(made);

  expect(run.status).toBe("finished");
  expect(run.trials[0]).toMatchObject({
    status: "ungraded",
    errorKind: "judge",
    error: 'Judge "Otto": 503 overloaded',
    judgements: [{ grade: 1 }, { error: "503 overloaded" }, { grade: 1 }],
  });
  expect(run.trials[0]!.grade).toBeUndefined();
  expect(run.trials[0]!.retried).toBeUndefined();
  expect(run.trials[1]!.grade).toBe(1);
  expect(run.validityNotes).toContain("1 Trial has no grade: a member of the Judge Panel could not be asked.");
});

const refusal = async (judges: Record<string, string>, named = Object.keys(judges)) => {
  const made = await panel({ judges }, { benchmark: `${BENCHMARK}judges: [${named.join(", ")}]\n` });
  const error = await benchmarked(made).then(
    () => undefined,
    (e: { code: string; problems: string[] }) => e,
  );
  expect(error?.code).toBe("invalid-benchmark");
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
  expect((await made.engine.benchmark("answers")).cases[0]!.problems).toEqual(error!.problems);
  await expect(made.engine.setBenchmarkJudges("answers", named)).rejects.toMatchObject({ problems: error!.problems });
  return error!.problems;
};

it("refuses a panel of two", async () => {
  expect(await refusal({ Ann: "anthropic", Otto: "openai" })).toEqual([
    "its Benchmark names 2 judges: name one, or a Judge Panel of 3 to 5",
  ]);
});

it("refuses a panel of six", async () => {
  const six = { ...FOUR, Olga: "openai", Zed: "azure-openai" };

  expect(await refusal(six)).toEqual(["its Benchmark names 6 judges: name one, or a Judge Panel of 3 to 5"]);
});

it("refuses a panel from fewer than 3 Providers", async () => {
  expect(await refusal({ Ann: "anthropic", Cleo: "anthropic", Otto: "openai" })).toEqual([
    "its Judge Panel has judges from 2 Providers (anthropic, openai): name judges from at least 3",
  ]);
});

it("refuses a panel that names a judge twice", async () => {
  expect(await refusal(THREE, ["Ann", "Otto", "Zoe", "ann"])).toEqual(['its Judge Panel names "Ann" twice']);
});

it("refuses a panel with two members that are the same model", async () => {
  const made = await panel({
    judges: FOUR,
    files: {
      ".telemachus/model-profiles.yaml": profilesOf(FOUR).replace("model: m-cleo", "model: m-ann"),
    },
  });

  await expect(benchmarked(made)).rejects.toMatchObject({
    problems: ['judges "Ann" and "Cleo" are the same model, m-ann on anthropic: each member needs its own'],
  });
});

it("refuses a panel with any member from a provider that only one side uses", async () => {
  const writerOn = (provider: string) =>
    WRITER.replace("model: { name: m }", `model: { provider: ${provider}, name: m }`);
  const made = await panel({}, { workflows: { writer: writerOn("anthropic"), other: writerOn("openai") } });
  const sides = { baseline: await made.side("writer"), candidate: await made.side("other") };

  await expect(made.engine.startBenchmarkRun({ benchmark: "answers", ...sides, k: 1 })).rejects.toMatchObject({
    code: "biased-judge",
    problems: [
      'Judge "Ann" is from anthropic, a provider that only the baseline uses',
      'Judge "Otto" is from openai, a provider that only the candidate uses',
    ],
  });
});

it("lists the Trials the panel split on", async () => {
  const made = await panel({
    votes: { Ann: ["pass", "pass"], Otto: ["pass", "pass"], Zoe: ["pass", "fail"] },
  });

  const run = await benchmarked(made);

  expect(splitTrials(run.trials)).toEqual([run.trials[1]]);
});

it("takes scores on either side of 0.5 for a split, and no other difference", async () => {
  const made = await panel(
    { votes: { Ann: [0.9, 0.5], Otto: [0.6, 0.5], Zoe: [1, 0.4] } },
    { cases: { "forty-two": judgedCase("score") } },
  );

  const run = await benchmarked(made);

  expect(splitTrials(run.trials)).toEqual([run.trials[1]]);
});

/** `count` committed labels, each of another result, with the grade each member gave it. */
function labels(...kinds: [count: number, label: "pass" | "fail", grades: (0 | 1)[]][]) {
  let n = 0;
  return Object.fromEntries(
    kinds.flatMap(([count, label, grades]) =>
      Array.from({ length: count }, () => {
        const judged = Object.entries(THREE)
          .slice(0, grades.length)
          .map(([name, provider], i) => `{ provider: ${provider}, model: ${modelOf(name)}, grade: ${grades[i]} }`);
        return [
          `.telemachus/benchmarks/answers/labels/forty-two-${n++}.yaml`,
          `case: forty-two\nlabel: ${label}\njudged: [${judged.join(", ")}]\nshown: result ${n}\n`,
        ];
      }),
    ),
  );
}

it("measures each member and the panel's majority against the labels", async () => {
  // Each member is wrong on a third of the results, never two on the same one, so the majority is always right.
  const made = await panel({
    files: labels(
      [5, "pass", [0, 1, 1]],
      [5, "pass", [1, 0, 1]],
      [5, "pass", [1, 1, 0]],
      [5, "fail", [1, 0, 0]],
      [5, "fail", [0, 1, 0]],
      [5, "fail", [0, 0, 1]],
    ),
  });

  const calibration = await made.engine.calibration("answers");

  expect(calibration.judges.map((j) => [j.judge.profile, j.labels, j.kappa!.toFixed(2)])).toEqual([
    ["Ann", 30, "0.33"],
    ["Otto", 30, "0.33"],
    ["Zoe", 30, "0.33"],
  ]);
  expect(calibration.panel).toEqual({ labels: 30, kappa: 1, trust: "partial" });
});

it("runs on a panel whose grade agrees, however poorly each member does, and says it is not fully calibrated", async () => {
  const made = await panel({
    votes: { Ann: ["pass", "pass"], Otto: ["pass", "pass"], Zoe: ["pass", "pass"] },
    files: labels(
      [5, "pass", [0, 1, 1]],
      [5, "pass", [1, 0, 1]],
      [5, "pass", [1, 1, 0]],
      [5, "fail", [1, 0, 0]],
      [5, "fail", [0, 1, 0]],
      [5, "fail", [0, 0, 1]],
    ),
  });

  const run = await benchmarked(made, { collectLabels: false });

  expect(run.comparison).toBeDefined();
  expect(run.calibration!.panel).toMatchObject({ labels: 30, trust: "partial" });
  expect(run.validityNotes).toContain("Judge Panel not yet fully calibrated (30 labels, κ = 1.00).");
});

it("is refused when the panel's grade agrees poorly, however well one member does", async () => {
  // Ann agrees with you on every result, and the other two on none, so the majority is theirs.
  const made = await panel({ files: labels([15, "pass", [1, 0, 0]], [15, "fail", [0, 1, 1]]) });

  await expect(benchmarked(made, { collectLabels: false })).rejects.toMatchObject({
    code: "uncalibrated-judge",
    problems: ["the Judge Panel agrees with your labels at κ = -1.00, below 0.4"],
  });
});

it("counts only the labels every member has graded, so a new member starts the panel from none", async () => {
  // Labelled when Ann was the one judge.
  const made = await panel({ files: labels([20, "pass", [1]], [20, "fail", [0]]) });

  await expect(benchmarked(made, { collectLabels: false })).rejects.toMatchObject({
    problems: ["the Judge Panel rests on 0 Calibration Labels, and needs at least 30"],
  });
  const calibration = await made.engine.calibration("answers");
  expect(calibration.judges.map((j) => j.labels)).toEqual([40, 0, 0]);
});

it("gathers labels with a panel, each carrying every member's grade", async () => {
  const made = await panel({ votes: { Ann: ["pass", "pass"], Otto: ["pass", "pass"], Zoe: ["fail", "fail"] } });
  const run = await benchmarked(made);
  expect(run.collectingLabels).toBe(true);
  expect(run.comparison).toBeUndefined();

  const calibration = await made.engine.labelTrial(run.id, { case: "forty-two", side: "baseline", number: 1 }, "pass");

  expect(calibration.judges.map((j) => j.labels)).toEqual([1, 1, 1]);
  expect(calibration.panel).toMatchObject({ labels: 1, trust: "refused" });
});
