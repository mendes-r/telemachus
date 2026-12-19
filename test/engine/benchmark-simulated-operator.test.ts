import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { BENCHMARK, benchmarkWorkspace, measureOne, toolCall } from "../support/benchmark-fixture.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

const PROFILES = "profiles:\n  - { name: Stand-in, provider: anthropic, model: m-operator }\n";

const ASKER = `
name: Asker
inputs:
  - { name: text, type: string }
steps:
  - id: ask
    instruction: Ask what the number is, look around, then say what you found.
    model: { name: m }
    questions: true
    shell: true
    files: { write: false }
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
transitions:
  - { from: ask, to: write, guard: { type: operator-approval } }
`;

const CASE = {
  yaml: `
inputs: { text: "the number" }
grader:
  type: command
  run: test "$(cat answer.txt)" = 42
`,
};

/** What a Step's model sees, in the order it is asked: it asks, runs commands (one fails), then writes what it was told. */
const stepScripts = (): ScriptItem[][] => [
  [
    toolCall("ask_operator", { question: "Which number?" }),
    toolCall("run_command", { command: "pwd && git log --oneline | head -1" }),
    toolCall("run_command", { command: "cat missing-file.txt" }),
    toolCall("read_file", { path: "no/such/file.txt" }),
    new AIMessage("The Operator wants a number."),
  ],
  [toolCall("write_file", { path: "answer.txt", content: "42" }), new AIMessage("done")],
];

interface Models {
  steps: ScriptedChatModel[];
  operators: ScriptedChatModel[];
}

async function asking(
  operator: () => ScriptItem[],
  extra: { benchmark?: string; files?: Record<string, string> } = {},
) {
  const models: Models = { steps: [], operators: [] };
  const scripts = stepScripts();
  opened = await benchmarkWorkspace({
    workflows: { asker: ASKER },
    cases: { "the-number": CASE },
    benchmark: extra.benchmark ?? `${BENCHMARK}simulatedOperator: Stand-in\n`,
    files: { ".telemachus/model-profiles.yaml": PROFILES, ...extra.files },
    options: {
      chatModelFactory: (spec) => {
        const made = new ScriptedChatModel(spec.model === "m-operator" ? operator() : (scripts.shift() ?? []));
        (spec.model === "m-operator" ? models.operators : models.steps).push(made);
        return made;
      },
    },
  });
  return { ...opened, seen: models };
}

const measure = async (made: Opened, more: Record<string, unknown> = {}) =>
  (await measureOne(made.engine, { workflowId: "asker", k: 1, concurrency: 1, ...more })).done;

it("answers a Trial's Operator Question with the Simulated Operator's reply, briefed with the task", async () => {
  const made = await asking(() => [new AIMessage("42")]);

  const run = await measure(made, { keepTrialRepositories: true });

  const trial = run.trials[0]!;
  expect([trial.status, trial.grade]).toEqual(["graded", 1]);
  const record = (await made.engine.getRun(trial.runId!))!;
  expect(record.questions).toMatchObject([{ question: "Which number?", answer: "42", outcome: "answered" }]);
  expect(record.approvals).toMatchObject([{ step: "ask", decision: "approved", by: "benchmark-run" }]);
  expect(record.events.map((e) => e.type)).not.toContain("run-paused");
  const sent = made.seen.operators[0]!.calls[0]!.messages.map((m) => String(m.content)).join("\n");
  expect(sent).toContain("text: the number");
  expect(sent).toContain("Which number?");
});

it("fails the Trial as an infrastructure failure when the Simulated Operator fails", async () => {
  const made = await asking(() => []);

  const run = await measure(made);

  const trial = run.trials[0]!;
  expect([trial.status, trial.errorKind]).toEqual(["ungraded", "infrastructure"]);
  expect((await made.engine.getRun(trial.runId!))!.trial).toMatchObject({ infrastructureFailure: true });
});

it("refuses a Benchmark Run without a Simulated Operator when a Step may ask, before spending anything", async () => {
  const made = await asking(() => [new AIMessage("42")], { benchmark: BENCHMARK });

  await expect(measure(made)).rejects.toMatchObject({ code: "simulated-operator-required" });

  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
  expect(made.seen.steps).toEqual([]);
});

it("refuses a Simulated Operator that is no Model Profile", async () => {
  const made = await asking(() => [new AIMessage("42")], { benchmark: `${BENCHMARK}simulatedOperator: Nobody\n` });

  await expect(measure(made)).rejects.toMatchObject({ code: "invalid-benchmark" });
});

it("keeps the Simulated Operator in the Benchmark's settings", async () => {
  const made = await asking(() => [new AIMessage("42")], { benchmark: BENCHMARK });

  const draft = await made.engine.setBenchmarkSettings("asker", { simulatedOperator: "Stand-in" });
  expect(draft.simulatedOperator).toBe("Stand-in");
  expect((await made.engine.setBenchmarkSettings("asker", {})).simulatedOperator).toBeUndefined();
  await expect(made.engine.setBenchmarkSettings("asker", { simulatedOperator: "Nobody" })).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
});

/**
 * Words that would tell a model it is being measured, and the paths and texts that did. The line every Step that can't
 * ask is given ("No Operator is available during this Step") is an ordinary Run's too, so it is no giveaway.
 */
const GIVEAWAYS =
  /benchmark|trial|grader|grading|judge|simulated|\.telemachus\/trials|no operator is available right now|operator questions are closed/i;

/** The definitions of the tools a model was offered: their names, descriptions and parameter schemas. */
const toolsText = (bound: unknown[] = []) =>
  (bound as { name: string; description?: string; schema?: unknown }[])
    .map((t) => [t.name, t.description, JSON.stringify(t.schema)].join(" "))
    .join("\n");

it("gives a Trial's model nothing that mentions a benchmark, a trial, a grader, a judge or an absent Operator", async () => {
  const made = await asking(() => [new AIMessage("42")]);

  const run = await measure(made);

  expect(run.trials[0]!.grade).toBe(1);
  expect(made.seen.steps).toHaveLength(2);
  // Everything the Steps' models were sent: messages (system text, tool results, error texts, paths) and tool definitions.
  const received = made.seen.steps.flatMap((m) =>
    m.calls.flatMap((c) => [...c.messages.map((x) => String(x.content)), toolsText(c.bound)]),
  );
  const text = received.join("\n");
  // It must have really seen the question answered, the command results and the failures, or the audit says nothing.
  expect(text).toContain("42");
  expect(text).toContain("Run a shell command");
  expect(text).toMatch(/missing-file/);
  expect(text).toMatch(/worktrees\/run-/);
  expect(text).toMatch(/no\/such\/file/);
  expect(text.match(GIVEAWAYS)).toBeNull();
});
