import { readdirSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import type { BenchmarkRunRecord, BenchmarkRunRequest } from "../../src/engine/index.js";
import {
  ANSWER_CASE,
  benchmarkWorkspace,
  commit,
  git,
  toolCall,
  writesAnswer,
  type CaseFiles,
} from "../support/benchmark-fixture.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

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

async function request(made: Opened, more: Partial<BenchmarkRunRequest> = {}): Promise<BenchmarkRunRequest> {
  const side = await made.side();
  return { benchmark: "answers", baseline: side, candidate: side, ...more };
}
const benchmarked = async (made: Opened, more: Partial<BenchmarkRunRequest> = {}) =>
  (await made.engine.startBenchmarkRun(await request(made, more))).done;

/** A fixed stream of numbers from 0 to 1, the same for the same seed. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
}
const orderOf = (run: BenchmarkRunRecord) => run.trials.map((t) => `${t.case} ${t.number} ${t.side}`);
const TWO = { a: ANSWER_CASE, b: ANSWER_CASE };

it("plans Cases × 2 × K Trials, 5 per side by default, and records what was fixed at the start", async () => {
  const made = await workspace({ cases: { a: ANSWER_CASE, b: ANSWER_CASE } });

  const run = await benchmarked(made);

  expect(run).toMatchObject({ status: "finished", k: 5, margin: 0.1, verdictBy: "wins", concurrency: 2 });
  expect(run.trials).toHaveLength(20);
  expect(new Set(orderOf(run)).size).toBe(20);
  expect(run.models).toMatchObject({ baseline: { write: { model: "m" } }, candidate: { write: { model: "m" } } });
  expect(run.comparison).toMatchObject({
    cases: 2,
    baseline: 1,
    candidate: 1,
    difference: 0,
    wins: { pairs: 10, won: 0, lost: 0, tied: 1, score: 0, interval: [0, 0], pValue: 1 },
    verdict: "no-meaningful-difference",
  });
  expect(run.suspect).toEqual([]);
});

it("orders Trials by the injected random source, each next to the other side's Trial of the same Case", async () => {
  const run = async (seed: number) =>
    benchmarked(await workspace({ cases: TWO, options: { random: seeded(seed) } }), { k: 3, concurrency: 1 });

  // Each in a Workspace of its own, so they can go at once.
  const [first, again, other] = await Promise.all([run(1), run(1), run(2)]);

  expect(orderOf(again)).toEqual(orderOf(first));
  expect(orderOf(other)).not.toEqual(orderOf(first));
  for (let i = 0; i < first.trials.length; i += 2) {
    const [x, y] = [first.trials[i]!, first.trials[i + 1]!];
    expect([y.case, y.number]).toEqual([x.case, x.number]);
    expect([x.side, y.side].sort()).toEqual(["baseline", "candidate"]);
  }
  // Both the Cases and which side goes first are shuffled.
  expect(new Set(first.trials.map((t) => t.case).slice(0, 6)).size).toBeGreaterThan(1);
  expect(new Set(first.trials.filter((_, i) => i % 2 === 0).map((t) => t.side)).size).toBe(2);
}, 60_000);

it("refuses a K, margin or concurrency out of range, and starts nothing", async () => {
  const made = await workspace();

  for (const bad of [{ k: 0 }, { k: 1.5 }, { margin: -0.1 }, { margin: 2 }, { concurrency: 0 }, { concurrency: 9 }])
    await expect(benchmarked(made, bad)).rejects.toMatchObject({ code: "invalid-benchmark-run" });
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
});

/** Counts how many model calls are going at once; each Trial makes its calls one after another. */
function counted() {
  const count = { now: 0, most: 0 };
  class Slow extends ScriptedChatModel {
    override async _generate(...args: Parameters<ScriptedChatModel["_generate"]>) {
      count.most = Math.max(count.most, ++count.now);
      await new Promise((done) => setTimeout(done, 150));
      count.now--;
      return super._generate(...args);
    }
  }
  return { count, options: { chatModelFactory: () => new Slow(writesAnswer()) } };
}

it("runs as many Trials at once as the concurrency allows, 2 by default", async () => {
  const most = async (more: Partial<BenchmarkRunRequest>) => {
    const { count, options } = counted();
    const run = await benchmarked(await workspace({ options }), { k: 4, ...more });
    expect(run.trials.every((t) => t.status === "graded")).toBe(true);
    return count.most;
  };

  expect(await most({})).toBe(2);
  expect(await most({ concurrency: 1 })).toBe(1);
  expect(await most({ concurrency: 4 })).toBe(4);
  // 24 Trial repositories: too slow for the default limit when the whole suite is running.
}, 60_000);

const checked = (run: string, reference = ""): CaseFiles => ({
  yaml: `
inputs: { text: "42" }
grader: { type: command, run: ${JSON.stringify(run)} }
${reference}`,
});
const patch = (content: string) => `reference:
  patch: |
    diff --git a/answer.txt b/answer.txt
    new file mode 100644
    --- /dev/null
    +++ b/answer.txt
    @@ -0,0 +1 @@
    +${content}
`;
const READS_ANSWER = 'test "$(cat answer.txt)" = 42';

it("checks each Grader before any Trial: it must fail on the untouched Case commit and pass on the reference", async () => {
  const made = await workspace({
    cases: {
      "a-solved": checked("test -f README.md"),
      "b-wrong-reference": checked(READS_ANSWER, patch("41")),
      "c-broken-reference": checked(READS_ANSWER, "reference: { patch: nonsense }\n"),
      "d-good": checked(READS_ANSWER, patch("42")),
      "e-no-reference": checked(READS_ANSWER),
    },
  });

  const check = await made.engine.checkGraders("answers");

  expect(check.cases.map((c) => [c.case, c.problems.length > 0, c.referenced])).toEqual([
    ["a-solved", true, false],
    ["b-wrong-reference", true, true],
    ["c-broken-reference", true, true],
    ["d-good", false, true],
    ["e-no-reference", false, false],
  ]);
  expect(check.cases[0]!.problems[0]).toContain("untouched");
  expect(check.cases[1]!.problems[0]).toContain("reference");
  expect(check.cases[2]!.problems[0]).toContain("patch");

  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "grader-check-failed",
    problems: [
      expect.stringContaining("a-solved"),
      expect.stringContaining("b-wrong-reference"),
      expect.stringContaining("c-broken-reference"),
    ],
  });
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
  expect(made.models).toEqual([]);
  expect(readdirSync(join(made.ws.dir, ".telemachus/trials"))).toEqual([".gitignore"]);
});

it("blocks the start when a Grader can't get as far as judging the untouched Case commit", async () => {
  const grader = (yaml: string): CaseFiles => ({
    yaml: `inputs: { text: "42" }\ngrader: { type: command, ${yaml} }\n`,
  });
  const made = await workspace({
    cases: {
      "a-missing": grader("run: no-such-test-runner --all"),
      "b-setup": grader('setup: "echo no network >&2; exit 4", run: exit 1'),
      "c-hangs": grader("run: sleep 30, timeoutSeconds: 0.5"),
      "d-setup-hangs": grader("setup: sleep 30, run: exit 1, timeoutSeconds: 0.5"),
      "e-fails": grader("run: exit 1"),
    },
  });

  const check = await made.engine.checkGraders("answers");

  const [missing, setup, hangs, setupHangs, fails] = check.cases.map((c) => c.problems.join(" "));
  expect(missing).toContain("could not be run");
  expect(missing).toContain("no-such-test-runner");
  expect(setup).toContain("setup failed");
  expect(setup).toContain("no network");
  expect(hangs).toContain("timed out");
  expect(setupHangs).toContain("timed out");
  expect(fails).toBe("");
  await expect(benchmarked(made)).rejects.toMatchObject({ code: "grader-check-failed" });
  expect(made.models).toEqual([]);
});

it("takes a reference commit, and only warns about a Case without a reference", async () => {
  const made = await workspace({ cases: { plain: ANSWER_CASE } });
  git(made.ws.dir, "checkout", "-q", "-b", "solution");
  const solution = commit(made.ws, { "answer.txt": "42\n" });
  git(made.ws.dir, "checkout", "-q", "main");
  commit(made.ws, {
    ".telemachus/benchmarks/answers/cases/solved.yaml": `commit: ${made.base}\n${ANSWER_CASE.yaml}reference: { commit: ${solution} }\n`,
    ".telemachus/benchmarks/answers/cases/solved/check/answer.sh": ANSWER_CASE.hidden!["check/answer.sh"]!,
  });

  const run = await benchmarked(made, { k: 1 });

  expect(run.status).toBe("finished");
  expect(run.unreferenced).toEqual(["plain"]);
  commit(made.ws, {
    ".telemachus/benchmarks/answers/cases/solved.yaml": `commit: ${made.base}\n${ANSWER_CASE.yaml}reference: { commit: deadbeef01 }\n`,
  });
  await expect(benchmarked(made)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining("deadbeef01"),
  });
});

const workflow = (more: string, step = "") => `
name: Writer
inputs:
  - { name: text, type: string }
${more}
steps:
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
${step}
`;

const overloaded = () => {
  throw new Error("529 overloaded");
};

it("grades a Trial whose Step ran out of attempts as 0, without running the Grader", async () => {
  const made = await workspace({
    workflows: { writer: workflow("maxAttempts: 1", "    output: { fields: [{ name: total, type: number }] }") },
    script: () => [toolCall("extract", { total: "many" })],
  });

  const run = await benchmarked(made, { k: 1 });

  expect(run.trials.map((t) => [t.status, t.grade, t.errorKind])).toEqual([
    ["graded", 0, "exhausted"],
    ["graded", 0, "exhausted"],
  ]);
  expect(run.trials[0]!.error).toContain("ran out of attempts");
  expect(run.trials[0]!.graderOutput).toBeUndefined();
  expect(run.trials[0]!.retried).toBeUndefined();
  expect(run.suspect).toEqual(["forty-two"]);
});

it("grades a Trial whose Run fails by its own doing as 0", async () => {
  const made = await workspace({
    workflows: { writer: workflow("maxTurns: 1") },
    script: () => [toolCall("write_file", { path: "answer.txt", content: "42" })],
  });

  const run = await benchmarked(made, { k: 1 });

  expect(run.trials.map((t) => [t.status, t.grade, t.errorKind])).toEqual([
    ["graded", 0, "failed"],
    ["graded", 0, "failed"],
  ]);
  expect(run.trials[0]!.error).toContain("used all 1 Turns");
  expect(run.trials[0]!.diff).toContain("+42");
  expect(run.trials[0]!.retried).toBeUndefined();
});

it("retries a Trial that fails for an infrastructure reason, once", async () => {
  let made = 0;
  // The first model made fails; the retry and the other side get a working one.
  const opened = await workspace({ script: () => (made++ === 0 ? [overloaded] : writesAnswer()) });

  const run = await benchmarked(opened, { k: 1, concurrency: 1 });

  expect(run.trials.map((t) => [t.status, t.grade])).toEqual([
    ["graded", 1],
    ["graded", 1],
  ]);
  const [first] = run.trials;
  expect(first!.retried).toMatchObject({ error: expect.stringContaining("529 overloaded") });
  expect(first!.retried!.runId).not.toBe(first!.runId);
  // Whose doing the failure was is an event of the Run, and its record only the fold of it (ADR 0012).
  const failed = (await opened.engine.getRun(first!.retried!.runId!))!;
  expect(failed.events.at(-1)).toMatchObject({ type: "run-finished", status: "failed", infrastructureFailure: true });
  expect(failed.trial).toMatchObject({ infrastructureFailure: true });
  expect(first!.error).toBeUndefined();
  expect(run.trials[1]!.retried).toBeUndefined();
});

it("reports a Trial that fails for an infrastructure reason twice apart, with no grade", async () => {
  let made = 0;
  // Every model of the first Trial and its retry fails.
  const opened = await workspace({ script: () => (made++ < 2 ? [overloaded] : writesAnswer()) });

  const run = await benchmarked(opened, { k: 1, concurrency: 1 });

  expect(run.status).toBe("finished");
  expect(run.trials.map((t) => [t.status, t.grade, t.errorKind])).toEqual([
    ["ungraded", undefined, "infrastructure"],
    ["graded", 1, undefined],
  ]);
  expect(run.trials[0]!.error).toContain("529 overloaded");
  expect(run.comparison).toMatchObject({ cases: 0, verdict: "cant-tell" });
  expect(run.suspect).toEqual([]);
  expect(readdirSync(join(opened.ws.dir, ".telemachus/trials"))).toEqual([".gitignore"]);
});

it("pairs Trial i of one side with Trial i of the other, and leaves out one whose partner has no grade", async () => {
  // In planned order: the baseline's Trial 1 and its retry fail; both sides then pass, except the candidate's Trial 2.
  const wrong = () => [toolCall("write_file", { path: "answer.txt", content: "41" }), new AIMessage("done")];
  const scripts = [[overloaded], [overloaded], writesAnswer(), writesAnswer(), wrong()];
  let made = 0;
  const opened = await workspace({ script: () => scripts[made++]! });

  const run = await benchmarked(opened, { k: 2, concurrency: 1 });

  expect(run.trials.map((t) => [t.side, t.number, t.grade])).toEqual([
    ["baseline", 1, undefined],
    ["candidate", 1, 1],
    ["baseline", 2, 1],
    ["candidate", 2, 0],
  ]);
  // Only Trial 2 is a pair, and the baseline won it. The candidate's Trial 1 still counts in its mean grade.
  expect(run.verdictBy).toBe("wins");
  expect(run.comparison).toMatchObject({ cases: 1, wins: { pairs: 1, score: -1 }, baseline: 1, candidate: 0.5 });
});

it("saves and announces the record after every Trial, with no verdict until the last", async () => {
  const made = await workspace();
  const seen: { graded: number; verdict: boolean }[] = [];
  made.engine.onBenchmarkRunsChange(([run]) =>
    seen.push({ graded: run!.trials.filter((t) => t.status === "graded").length, verdict: !!run!.comparison }),
  );

  await benchmarked(made, { k: 2, concurrency: 1 });
  await made.engine.idle();

  expect([...new Set(seen.map((s) => s.graded))]).toEqual([0, 1, 2, 3, 4]);
  expect(seen.filter((s) => s.verdict).every((s) => s.graded === 4)).toBe(true);
  expect(seen.at(-1)).toEqual({ graded: 4, verdict: true });
});

it("measures the guardrails over the graded Trials, against the limits fixed at the start", async () => {
  const made = await workspace({ cases: TWO });
  const plain = await workspace({ cases: TWO });

  const run = await benchmarked(made, { k: 1, guardrails: { turns: 0.2 } });
  const unlimited = await benchmarked(plain, { k: 1 });

  expect(run.guardrails).toEqual({ turns: 0.2 });
  const turns = run.comparison!.guardrails!.find((g) => g.measure === "turns")!;
  expect(turns).toMatchObject({ baseline: 2, candidate: 2, difference: 0, limit: 0.2, broken: false });
  expect(run.comparison!.guardrails!.map((g) => g.measure)).toEqual(["turns", "latencyMs", "visits"]);
  expect(unlimited.guardrails).toBeUndefined();
});

it("refuses a guardrail limit below 0 or of no known measurement", async () => {
  const made = await workspace();

  for (const guardrails of [{ cost: -0.1 }, { turns: Number.NaN }, { tokens: 1 } as object])
    await expect(benchmarked(made, { guardrails })).rejects.toMatchObject({ code: "invalid-benchmark-run" });
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
});
