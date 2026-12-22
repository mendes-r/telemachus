import { afterEach, expect, it } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import {
  BENCHMARK,
  benchmarkWorkspace,
  git,
  measureOne,
  toolCall,
  writesAnswer,
} from "../support/benchmark-fixture.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
const opened: Opened[] = [];
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => {
  const made = await benchmarkWorkspace({ cases: {}, ...args[0] });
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

const ANSWER = { type: "command", run: 'test "$(cat answer.txt)" = 42' } as const;

it("grades a finished Reference Run against its own worktree, and never an ordinary Run", async () => {
  const made = await workspace();

  const reference = await (
    await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })
  ).done;
  const ordinary = await (await made.engine.startRun("writer", { text: "42" })).done;

  expect(reference.status).toBe("succeeded");
  expect(reference.reference).toMatchObject({ state: "waiting", graded: { grade: 1 } });
  expect(reference.reference?.result).toMatch(/^[0-9a-f]{40}$/);
  expect(ordinary.reference).toBeUndefined();
});

const refs = (dir: string, pattern: string) => git(dir, "for-each-ref", "--format=%(refname) %(objectname)", pattern);

it("freezes a waiting Reference Run into one commit on the Benchmarks branch and two refs, and nothing else moves", async () => {
  const made = await workspace();
  const { dir } = made.ws;
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done;
  expect(await made.engine.referenceRuns()).toHaveLength(1);
  const before = {
    head: git(dir, "rev-parse", "HEAD"),
    branches: git(dir, "for-each-ref", "refs/heads", "--format=%(refname) %(objectname)")
      .split("\n")
      .filter((l) => !l.includes("telemachus/benchmarks")),
    status: git(dir, "status", "--porcelain"),
    commits: Number(git(dir, "rev-list", "--count", "telemachus/benchmarks")),
  };

  const frozen = await made.engine.freezeReferenceRun(run.id, { label: "pass" });

  expect(Number(git(dir, "rev-list", "--count", "telemachus/benchmarks"))).toBe(before.commits + 1);
  expect(git(dir, "rev-parse", "HEAD")).toBe(before.head);
  expect(git(dir, "status", "--porcelain")).toBe(before.status);
  expect(
    git(dir, "for-each-ref", "refs/heads", "--format=%(refname) %(objectname)")
      .split("\n")
      .filter((l) => !l.includes("telemachus/benchmarks")),
  ).toEqual(before.branches);
  expect(frozen).toMatchObject({
    commit: made.base,
    inputs: { text: "42" },
    grader: ANSWER,
    referenceRun: { grade: 1, label: "pass", questions: [] },
  });
  expect(frozen.referenceRun?.measurements?.turns).toBeGreaterThan(0);
  expect(refs(dir, `refs/telemachus/cases/${frozen.id}/`)).toBe(
    `refs/telemachus/cases/${frozen.id}/result ${run.reference!.result}\nrefs/telemachus/cases/${frozen.id}/start ${made.base}`,
  );
  expect(await made.engine.referenceRuns()).toEqual([]);
  expect((await made.engine.getRun(run.id))?.reference).toMatchObject({ state: "frozen", caseId: frozen.id });
  expect((await made.engine.benchmark("writer")).cases.map((c) => c.id)).toEqual([frozen.id]);
});

it("discards a Reference Run without writing anything", async () => {
  const made = await workspace();
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done;
  const tip = git(made.ws.dir, "rev-parse", "telemachus/benchmarks");

  await made.engine.discardReferenceRun(run.id);

  expect(git(made.ws.dir, "rev-parse", "telemachus/benchmarks")).toBe(tip);
  expect(refs(made.ws.dir, "refs/telemachus/cases/")).toBe("");
  expect(await made.engine.referenceRuns()).toEqual([]);
  await expect(made.engine.freezeReferenceRun(run.id)).rejects.toMatchObject({ code: "not-a-reference-run" });
});

it("grades and freezes a failed Reference Run, and a Draft Run", async () => {
  const failing = `${"name: Writer\ninputs:\n  - { name: text, type: string }\n"}steps:\n  - id: write\n    instruction: Write.\n    model: { name: m }\n    files: { write: true }\n`;
  const made = await workspace({
    script: () => [],
    workflows: { writer: failing },
  });
  made.ws.write({ ".telemachus/workflows/writer.yaml": `${failing}# edited\n` });

  const run = await (await made.engine.startRun("writer", { text: "x" }, { reference: { grader: ANSWER } })).done;

  expect(run.status).toBe("failed");
  expect(run.draft).toBe(true);
  expect(run.reference?.graded?.grade).toBe(0);
  expect((await made.engine.freezeReferenceRun(run.id)).referenceRun?.grade).toBe(0);
});

it("refuses to freeze a Run that is not a Reference Run, or criteria that can't grade", async () => {
  const made = await workspace();
  const plain = await (await made.engine.startRun("writer", { text: "42" })).done;

  await expect(made.engine.freezeReferenceRun(plain.id)).rejects.toMatchObject({ code: "not-a-reference-run" });
  await expect(
    made.engine.startRun("writer", { text: "42" }, { reference: { grader: { type: "command", run: "" } } }),
  ).rejects.toMatchObject({ code: "invalid-reference-run" });
  await expect(
    made.engine.startRun("writer", { text: "42" }, { reference: { grader: { type: "judge", rubric: "good" } } }),
  ).rejects.toMatchObject({ code: "invalid-reference-run" });
  expect(await made.engine.listRuns()).toHaveLength(1);
});

const received = (models: ScriptedChatModel[]) =>
  models
    .flatMap((m) => m.calls.flatMap((c) => [...c.messages.map((x) => String(x.content)), JSON.stringify(c.bound)]))
    .join("\n")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>");

it("gives a Reference Run's model exactly what an ordinary Run's model gets", async () => {
  const made = await workspace();
  await (
    await made.engine.startRun("writer", { text: "42" })
  ).done;
  await (
    await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })
  ).done;

  expect(made.models).toHaveLength(2);
  expect(received([made.models[1]!])).toBe(received([made.models[0]!]));
});

const PROFILES = "profiles:\n  - { name: Stand-in, provider: anthropic, model: m-operator }\n";
const ASKER = `
name: Asker
inputs:
  - { name: text, type: string }
steps:
  - id: ask
    instruction: Ask what the number is, then write it.
    model: { name: m }
    questions: true
    files: { write: true }
`;
const asking = () => [
  toolCall("ask_operator", { question: "Which number?" }),
  toolCall("write_file", { path: "answer.txt", content: "42" }),
  new AIMessage("done"),
];

it("freezes the Operator Questions and Answers, and briefs a Trial's Simulated Operator with them", async () => {
  const operators: ScriptedChatModel[] = [];
  const made = await workspace({
    workflows: { asker: ASKER },
    benchmark: `${BENCHMARK}simulatedOperator: Stand-in\n`,
    files: { ".telemachus/model-profiles.yaml": PROFILES },
    options: {
      chatModelFactory: (spec) => {
        const model = new ScriptedChatModel(spec.model === "m-operator" ? [new AIMessage("42")] : asking());
        if (spec.model === "m-operator") operators.push(model);
        return model;
      },
    },
  });
  const handle = await made.engine.startRun("asker", { text: "the number" }, { reference: { grader: ANSWER } });
  for (
    let i = 0;
    i < 200 && !(await made.engine.getRun(handle.id))?.events.some((e) => e.type === "question-asked");
    i++
  )
    await new Promise((r) => setTimeout(r, 10));
  await made.engine.answerRun(handle.id, "Forty-two, please");
  const run = await handle.done;

  const frozen = await made.engine.freezeReferenceRun(run.id);

  expect(frozen.referenceRun?.questions).toEqual([{ question: "Which number?", answer: "Forty-two, please" }]);
  const trial = (await (await measureOne(made.engine, { workflowId: "asker", k: 1, concurrency: 1 })).done).trials[0]!;
  expect(trial.status).toBe("graded");
  const sent = operators[0]!.calls[0]!.messages.map((m) => String(m.content)).join("\n");
  expect(sent).toContain("Which number?");
  expect(sent).toContain("Forty-two, please");
});

it("hashes a case by its start commit, Run Inputs and Grader, not by what its Reference Run left", async () => {
  const made = await workspace();
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done;
  const { id } = await made.engine.freezeReferenceRun(run.id);
  const first = await (await measureOne(made.engine, { k: 1, concurrency: 1 })).done;

  await made.engine.freezeReferenceRun(
    (await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done).id,
    { label: "fail" },
  );
  const other = (await made.engine.benchmark("writer")).cases.map((c) => c.id).find((c) => c !== id)!;
  const second = await (await measureOne(made.engine, { k: 1, concurrency: 1 })).done;

  expect(second.caseHashes![other]).toEqual(second.caseHashes![id]);
  expect(second.caseHashes![id]).toEqual(first.caseHashes![id]);
});

const JUDGE_PROFILES = "profiles:\n  - { name: Grading, provider: anthropic, model: m-judge }\n";
const RUBRIC = { type: "judge", rubric: "answer.txt holds 42." } as const;

const verdictOf = (verdict: "pass" | "fail") => toolCall("extract", { reasoning: `It is a ${verdict}.`, verdict });

async function judged(verdict: "pass" | "fail", judge = new ScriptedChatModel([verdictOf(verdict)])) {
  const made = await workspace({
    benchmark: `${BENCHMARK}judges: [Grading]\n`,
    files: { ".telemachus/model-profiles.yaml": JUDGE_PROFILES },
    options: {
      chatModelFactory: (spec) => (spec.model === "m-judge" ? judge : new ScriptedChatModel(writesAnswer())),
    },
  });
  return { made, judge };
}

it("grades a Reference Run with a Judge Grader from what it changed, and keeps the Designer's label beside the judge's grade", async () => {
  const { made, judge } = await judged("pass");
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: RUBRIC } })).done;

  expect(run.reference?.graded).toMatchObject({ grade: 1, reasoning: "It is a pass." });
  const shown = String(judge.calls[0]!.messages.at(-1)!.content);
  expect(shown).toContain("answer.txt holds 42.");
  expect(shown).toContain("+42");

  const frozen = await made.engine.freezeReferenceRun(run.id, { label: "fail" });

  expect(frozen.referenceRun).toMatchObject({ grade: 1, label: "fail", reasoning: "It is a pass." });
  const labels = (await made.engine.calibration("writer")).judges;
  expect(JSON.stringify(labels)).toContain("m-judge");
});

/** A judge that answers when it is let go, and says when it has been asked. */
function heldJudge() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked!: () => void;
  const wasAsked = new Promise<void>((resolve) => (asked = resolve));
  const answer = async () => {
    asked();
    await held;
    return verdictOf("pass");
  };
  return { answer, release, wasAsked };
}

const BEING_GRADED = { code: "run-active", message: expect.stringContaining("being graded") };

it("can't be frozen or let go while it is first graded, so a Benchmark Case never misses its grade", async () => {
  const { answer, release, wasAsked } = heldJudge();
  const { made } = await judged("pass", new ScriptedChatModel([answer]));
  const handle = await made.engine.startRun("writer", { text: "42" }, { reference: { grader: RUBRIC } });
  await wasAsked;

  await expect(made.engine.freezeReferenceRun(handle.id)).rejects.toMatchObject(BEING_GRADED);
  await expect(made.engine.discardReferenceRun(handle.id)).rejects.toMatchObject(BEING_GRADED);
  await expect(made.engine.setReferenceCriteria(handle.id, ANSWER)).rejects.toMatchObject(BEING_GRADED);
  await expect(made.engine.discardRun(handle.id)).rejects.toMatchObject(BEING_GRADED);

  release();
  await handle.done;
  expect((await made.engine.freezeReferenceRun(handle.id)).referenceRun).toMatchObject({ grade: 1 });
});

it("loses no other change to a Reference Run while it is graded again", async () => {
  const { answer, release, wasAsked } = heldJudge();
  const { made } = await judged("pass", new ScriptedChatModel([answer]));
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done;
  const again = made.engine.setReferenceCriteria(run.id, RUBRIC);
  await wasAsked;

  await expect(made.engine.discardReferenceRun(run.id)).rejects.toMatchObject(BEING_GRADED);
  await expect(made.engine.freezeReferenceRun(run.id)).rejects.toMatchObject(BEING_GRADED);
  await expect(made.engine.discardRun(run.id)).rejects.toMatchObject(BEING_GRADED);
  await expect(made.engine.deleteRun(run.id)).rejects.toMatchObject(BEING_GRADED);

  release();
  expect((await again).reference).toMatchObject({ state: "waiting", graded: { grade: 1 } });
  expect((await made.engine.discardReferenceRun(run.id)).reference?.state).toBe("discarded");
  expect((await made.engine.getRun(run.id))?.reference?.state).toBe("discarded");
});

it("refuses to freeze with a label that is no grade", async () => {
  const made = await workspace();
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done;

  await expect(made.engine.freezeReferenceRun(run.id, { label: "maybe" as never })).rejects.toMatchObject({
    code: "invalid-calibration-label",
  });
  expect(await made.engine.referenceRuns()).toHaveLength(1);
});

it("grades a Reference Run again with changed criteria, and says why when it can't be graded", async () => {
  const made = await workspace();
  const run = await (await made.engine.startRun("writer", { text: "42" }, { reference: { grader: ANSWER } })).done;

  const wrong = await made.engine.setReferenceCriteria(run.id, { type: "command", run: "exit 1" });
  expect(wrong.reference).toMatchObject({ grader: { run: "exit 1" }, graded: { grade: 0 } });

  const unusable = await made.engine.setReferenceCriteria(run.id, { type: "command", run: "nonexistent-command-x" });
  expect(unusable.reference?.graded).toBeUndefined();
  expect(unusable.reference?.gradeError).toMatch(/could not be run/);
  await expect(made.engine.setReferenceCriteria(run.id, { type: "nope" })).rejects.toMatchObject({
    code: "invalid-reference-run",
  });
  expect((await made.engine.freezeReferenceRun(run.id)).referenceRun?.grade).toBeUndefined();
});
