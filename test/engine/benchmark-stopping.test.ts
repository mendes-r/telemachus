import { afterEach, expect, it } from "vitest";
import { openEngine, type BenchmarkRunRecord, type BenchmarkRunRequest } from "../../src/engine/index.js";
import { ANSWER_CASE, benchmarkWorkspace, writesAnswer } from "../support/benchmark-fixture.js";
import { fakeClock } from "../support/fake-clock.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
const opened: Opened[] = [];
afterEach(async () => {
  for (const { engine, ws } of opened.splice(0)) {
    await engine.idle();
    await engine.close();
    ws.cleanup();
  }
});

const CLAUDE = `
name: Writer
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: Write the file.
    model: { provider: claude-code, name: x }
    files: { write: true }
`;

/** The Turns of one successful Trial, costing `usd` by the subscription's estimate. */
const trialTurns = (usd = 0): FakeTurn[] => [
  { calls: [{ name: "write_file", args: { path: "answer.txt", content: "42" } }] },
  { text: "done", usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: usd } },
];
const RESETS = "2026-07-30T13:00:00.000Z";
const HOUR = 3_600_000;

async function subscribed(script: FakeTurn[], options: Parameters<typeof benchmarkWorkspace>[0] = {}) {
  const host = new FakeHost(script);
  const clock = fakeClock();
  const made = await benchmarkWorkspace({
    workflows: { writer: CLAUDE },
    ...options,
    options: { hosts: { "claude-code": host }, clock, ...options.options },
  });
  opened.push(made);
  return { ...made, host, clock };
}

async function started(made: Opened, more: Partial<BenchmarkRunRequest> = {}) {
  const side = await made.side();
  return made.engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: side,
    candidate: side,
    k: 1,
    concurrency: 1,
    ...more,
  });
}

/** Resolves with the first record of the Benchmark Run that `holds`. */
function until(made: Opened, holds: (run: BenchmarkRunRecord) => boolean) {
  return new Promise<BenchmarkRunRecord>((resolve) => {
    const stop = made.engine.onBenchmarkRunsChange(([run]) => {
      if (run && holds(run)) {
        stop();
        resolve(structuredClone(run));
      }
    });
  });
}

it("pauses the whole Benchmark Run at a subscription limit and reruns the Trial at the reset time", async () => {
  const made = await subscribed([
    {
      text: "half",
      usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.5 },
      limit: { reason: "5-hour limit reached", resetsAt: RESETS },
    },
    ...trialTurns(),
    ...trialTurns(),
  ]);
  const { done } = await started(made);

  const paused = await until(made, (run) => !!run.pause);

  expect(paused.status).toBe("running");
  expect(paused.pause).toEqual({ reason: "5-hour limit reached", resetsAt: RESETS, resumesAt: RESETS });
  expect(paused.trials.map((t) => t.status)).toEqual(["waiting", "waiting"]);
  // Nothing more starts before the reset time.
  made.clock.advance(4 * HOUR);
  await new Promise((r) => setTimeout(r, 100));
  expect(made.host.turns).toBe(1);

  made.clock.advance(HOUR);
  const run = await done;

  expect(run.status).toBe("finished");
  expect(run.pause).toBeUndefined();
  expect(run.trials.map((t) => [t.status, t.grade, t.errorKind])).toEqual([
    ["graded", 1, undefined],
    ["graded", 1, undefined],
  ]);
  expect(run.trials[0]!.interrupted).toMatchObject([
    { error: "5-hour limit reached", measurements: { total: { estimatedCostUsd: 0.5 } } },
  ]);
  expect(run.trials[0]!.interrupted![0]!.runId).not.toBe(run.trials[0]!.runId);
  expect(run.trials[0]!.retried).toBeUndefined();
});

it("waits at a later limit when the first reset time had passed before anything was held back", async () => {
  const later = "2026-07-31T13:00:00.000Z";
  const limit = (resetsAt: string) => ({ limit: { reason: "5-hour limit reached", resetsAt } });
  const made = await subscribed([limit(RESETS), limit(later), ...trialTurns(), ...trialTurns()]);
  // The reset time passes while the pause is being saved.
  const stop = made.engine.onBenchmarkRunsChange(([run]) => {
    if (!run?.pause) return;
    stop();
    made.clock.advance(6 * HOUR);
  });
  const { done } = await started(made);

  await until(made, (run) => run.pause?.resetsAt === later);
  await new Promise((r) => setTimeout(r, 200));

  expect(made.host.turns).toBe(2);
  made.clock.advance(24 * HOUR);
  const run = await done;
  expect(run.trials.map((t) => [t.grade, t.interrupted?.length])).toEqual([
    [1, 2],
    [1, undefined],
  ]);
});

it("tries again after 15 minutes, then twice as long, up to an hour, when no reset time is given", async () => {
  const limited = { limit: { reason: "Quota exhausted" } };
  const made = await subscribed([limited, limited, limited, limited, ...trialTurns(), limited, ...trialTurns()]);
  const { done } = await started(made);
  const waits: number[] = [];
  let last = "";
  let paused = false;
  made.engine.onBenchmarkRunsChange(([run]) => {
    paused = !!run?.pause;
    if (!run?.pause || run.pause.resumesAt === last) return;
    last = run.pause.resumesAt;
    expect(run.pause.resetsAt).toBeUndefined();
    waits.push((Date.parse(last) - made.clock.now()) / 60_000);
  });
  // Only through the pauses: a running Trial sleeps against its time limit, which the minutes would use up.
  const ticking = setInterval(() => paused && made.clock.advance(60_000), 2);

  const run = await done.finally(() => clearInterval(ticking));

  // A graded Trial shows the limit has lifted, so the waits start over.
  expect(waits).toEqual([15, 30, 60, 60, 15]);
  expect(run.trials.map((t) => [t.grade, t.interrupted?.length])).toEqual([
    [1, 4],
    [1, 1],
  ]);
});

it("does not take a subscription limit for the one infrastructure retry", async () => {
  const limited = { limit: { reason: "5-hour limit reached", resetsAt: RESETS } };
  // The baseline is cut short, then fails as the infrastructure does, then gets through.
  const made = await subscribed([limited, ...trialTurns(), ...trialTurns()]);
  const original = made.host.startSession.bind(made.host);
  let sessions = 0;
  made.host.startSession = async (request) => {
    if (++sessions === 2) throw new Error("529 overloaded");
    return original(request);
  };
  const { done } = await started(made);
  await until(made, (run) => !!run.pause);

  made.clock.advance(5 * HOUR);
  const run = await done;

  expect(run.trials.map((t) => t.status)).toEqual(["graded", "graded"]);
  expect(run.trials[0]!.interrupted).toHaveLength(1);
  expect(run.trials[0]!.retried).toMatchObject({ error: expect.stringContaining("529 overloaded") });
});

it("starts no more Trials once spent cost exceeds the budget, and judges the completed ones", async () => {
  const made = await subscribed([...trialTurns(0.4), ...trialTurns(0.4)], {
    cases: { a: ANSWER_CASE, b: ANSWER_CASE },
  });

  const run = await (await started(made, { budget: 0.5 })).done;

  expect(run).toMatchObject({ status: "finished", budget: 0.5, spentUsd: 0.8, stopped: "budget" });
  expect(run.trials.map((t) => t.status)).toEqual(["graded", "graded", "not-run", "not-run"]);
  expect(run.comparison).toMatchObject({ cases: 1, difference: 0 });
});

it("counts what interrupted and retried Runs spent against the budget", async () => {
  const limited = {
    usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.7 },
    limit: { reason: "5-hour limit reached", resetsAt: RESETS },
  };
  const made = await subscribed([limited]);

  // Already over budget, so there is nothing to wait for.
  const run = await (await started(made, { budget: 0.5 })).done;

  expect(run).toMatchObject({ status: "finished", spentUsd: 0.7, stopped: "budget" });
  expect(run.pause).toBeUndefined();
  expect(run.trials.map((t) => t.status)).toEqual(["not-run", "not-run"]);
});

it("does not say it stopped when the budget is only exceeded by the last Trial", async () => {
  const made = await subscribed([...trialTurns(0.4), ...trialTurns(0.4)]);

  const run = await (await started(made, { budget: 0.5 })).done;

  expect(run.spentUsd).toBe(0.8);
  expect(run.stopped).toBeUndefined();
});

it("refuses a budget it could not enforce, naming the Steps, and runs nothing", async () => {
  const api = CLAUDE.replace("provider: claude-code, name: x", "name: m");
  const copilot = CLAUDE.replace("claude-code", "copilot");
  const made = await subscribed([], {
    workflows: { writer: api, pilot: copilot },
    options: { hosts: { copilot: new FakeHost([]) } },
  });

  await expect(started(made, { budget: 1 })).rejects.toMatchObject({
    code: "unenforceable-budget",
    problems: [expect.stringContaining('Step "write"'), expect.stringContaining('Step "write"')],
  });
  const pilot = await made.side("pilot");
  await expect(started(made, { budget: 1, baseline: pilot, candidate: pilot })).rejects.toMatchObject({
    code: "unenforceable-budget",
    message: expect.stringContaining("copilot"),
  });
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
});

it("enforces a budget on an API Provider whose model has a price", async () => {
  const made = await subscribed([], {
    workflows: { writer: CLAUDE.replace("provider: claude-code, name: x", "name: m") },
    script: writesAnswer,
    options: { pricing: { m: { inputPerMTok: 1, outputPerMTok: 1 } } },
  });

  const run = await (await started(made, { budget: 1 })).done;

  expect(run.status).toBe("finished");
});

it("refuses a budget that is not above 0", async () => {
  const made = await subscribed([]);

  for (const budget of [0, -1, Number.NaN])
    await expect(started(made, { budget })).rejects.toMatchObject({ code: "invalid-benchmark-run" });
});

/** A host whose first Turn waits until the test lets it through. */
function held(made: Opened & { host: FakeHost }) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const original = made.host.startSession.bind(made.host);
  let first = true;
  made.host.startSession = async (request) => {
    if (first) {
      first = false;
      await released;
    }
    return original(request);
  };
  return release;
}

it("stops on request: the running Trial finishes, nothing more starts and the verdict covers it", async () => {
  const made = await subscribed([...trialTurns(), ...trialTurns()], { cases: { a: ANSWER_CASE, b: ANSWER_CASE } });
  const release = held(made);
  const { id, done } = await started(made);
  await until(made, (run) => !!run.trials[0]!.runId);

  const stopping = await made.engine.stopBenchmarkRun(id);
  expect(stopping).toMatchObject({ status: "running", stopped: "operator" });
  release();
  const run = await done;

  expect(run).toMatchObject({ status: "finished", stopped: "operator" });
  expect(run.trials.map((t) => [t.status, t.grade])).toEqual([
    ["graded", 1],
    ["not-run", undefined],
    ["not-run", undefined],
    ["not-run", undefined],
  ]);
  await expect(made.engine.stopBenchmarkRun(id)).rejects.toMatchObject({ code: "benchmark-run-not-active" });
  await expect(made.engine.stopBenchmarkRun("nope")).rejects.toMatchObject({ code: "unknown-benchmark-run" });
});

it("stops a paused Benchmark Run at once", async () => {
  const made = await subscribed([{ limit: { reason: "Weekly limit reached" } }]);
  const { id, done } = await started(made);
  await until(made, (run) => !!run.pause);

  await made.engine.stopBenchmarkRun(id);
  const run = await done;

  expect(run).toMatchObject({ status: "finished", stopped: "operator", comparison: { verdict: "cant-tell" } });
  expect(run.pause).toBeUndefined();
  expect(run.trials.map((t) => t.status)).toEqual(["not-run", "not-run"]);
  expect(run.trials[0]!.interrupted).toHaveLength(1);
  expect(made.clock.sleeping).toBe(0);
});

it("stops waiting when the engine closes, and fails the Benchmark Run when it is next opened", async () => {
  const made = await subscribed([{ limit: { reason: "Weekly limit reached" } }]);
  const { id, done } = await started(made);
  await until(made, (run) => !!run.pause);

  await made.engine.close();
  await done;

  expect(made.clock.sleeping).toBe(0);
  expect((await made.engine.getBenchmarkRun(id))!.status).toBe("running");

  const reopened = await openEngine({
    workspaceDir: made.ws.dir,
    env: {},
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  const failed = (await reopened.getBenchmarkRun(id))!;
  await reopened.close();

  expect(failed.status).toBe("failed");
  expect(failed.validityNotes).toContain("2 Trials have no grade, for an infrastructure reason.");
});
