import type { BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { benchmarkWorkspace, toolCall, type BenchmarkSetup, type CaseFiles } from "../support/benchmark-fixture.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
const workspace = async (setup: BenchmarkSetup) => (opened = await benchmarkWorkspace(setup));
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

const JUDGE = `
name: Judge
inputs:
  - { name: text, type: string }
steps:
  - id: judge
    instruction: Judge the text.
    model: { name: m }
    output:
      fields:
        - { name: verdict, type: choice, options: [approve, reject] }
        - { name: ok, type: yes-no }
        - { name: size, type: number }
        - { name: summary, type: text }
        - { name: note, type: text, required: false }
`;

const judged = () => [toolCall("extract", { verdict: "approve", ok: true, size: 3, summary: "Looks fine." })];

const expecting = (grader: string): CaseFiles => ({
  yaml: `inputs: { text: hi }\ngrader: { type: output-field, ${grader} }\n`,
});

async function benchmarked(made: Opened) {
  const side = await made.side("judge");
  return (await made.engine.startBenchmarkRun({ benchmark: "answers", baseline: side, candidate: side, k: 1 })).done;
}

it("grades a choice, yes/no, number or text field of the Output by exact match, and text also by pattern", async () => {
  const made = await workspace({
    workflows: { judge: JUDGE },
    script: judged,
    cases: {
      "choice-same": expecting("field: verdict, equals: approve"),
      "choice-other": expecting("field: verdict, equals: reject"),
      "yesno-word": expecting("field: ok, equals: yes"),
      "yesno-boolean": expecting("field: ok, equals: true"),
      "yesno-other": expecting("field: ok, equals: no"),
      "number-same": expecting("field: size, equals: 3"),
      "number-typed": expecting('field: size, equals: "3.0"'),
      "number-other": expecting("field: size, equals: 4"),
      "text-same": expecting('field: summary, equals: "Looks fine."'),
      "text-part": expecting("field: summary, equals: Looks"),
      "text-pattern": expecting('field: summary, pattern: "^Looks"'),
      "text-pattern-other": expecting('field: summary, pattern: "broken"'),
      absent: expecting("field: note, equals: x"),
    },
  });

  const run = await benchmarked(made);

  const grades = Object.fromEntries(run.trials.filter((t) => t.side === "baseline").map((t) => [t.case, t.grade]));
  expect(grades).toEqual({
    "choice-same": 1,
    "choice-other": 0,
    "yesno-word": 1,
    "yesno-boolean": 1,
    "yesno-other": 0,
    "number-same": 1,
    "number-typed": 1,
    "number-other": 0,
    "text-same": 1,
    "text-part": 0,
    "text-pattern": 1,
    "text-pattern-other": 0,
    absent: 0,
  });
  const other = run.trials.find((t) => t.case === "choice-other")!;
  expect(other.graderOutput).toBe('Step "judge" ended the Trial with verdict = "approve". Expected "reject".');
});

const REVIEW = `
name: Review
inputs:
  - { name: text, type: string }
steps:
  - id: triage
    instruction: Triage the text.
    model: { name: m }
    output:
      fields:
        - { name: verdict, type: choice, options: [approve, reject] }
    decidedBy: verdict
  - id: accept
    instruction: Accept it.
    model: { name: m }
    output:
      fields:
        - { name: verdict, type: choice, options: [approve, reject] }
  - id: refuse
    instruction: Refuse it.
    model: { name: m }
    output:
      fields:
        - { name: verdict, type: choice, options: [approve, reject] }
transitions:
  - { from: triage, to: accept, when: [approve] }
  - { from: triage, to: refuse, when: [reject] }
`;

it("reads the field from the Step the Trial ended on, not from an earlier one", async () => {
  const made = await workspace({
    workflows: { judge: REVIEW },
    // Triage approves and takes the Transition to "accept", which then rejects.
    script: () => [
      (messages: BaseMessage[]) =>
        toolCall("extract", {
          verdict: messages.some((m) => String(m.content).includes("Accept it.")) ? "reject" : "approve",
        }),
    ],
    cases: { "ends-rejecting": expecting("field: verdict, equals: reject") },
  });

  const run = await benchmarked(made);

  expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);
  expect(run.trials[0]!.graderOutput).toContain('Step "accept"');
});

it("tries nothing on the untouched commit or the reference of an Output Field Grader, and asks for no reference", async () => {
  const made = await workspace({
    workflows: { judge: JUDGE },
    script: judged,
    cases: {
      plain: expecting("field: ok, equals: yes"),
      referenced: {
        yaml: `${expecting("field: ok, equals: yes").yaml}reference: { patch: "not a patch\\n" }\n`,
      },
    },
  });

  const check = await made.engine.checkGraders("answers");
  expect(check.cases).toEqual([
    { case: "plain", referenced: false, unchecked: true, problems: [] },
    { case: "referenced", referenced: true, unchecked: true, problems: [] },
  ]);

  const run = await benchmarked(made);
  expect(run.status).toBe("finished");
  expect(run.unreferenced).toEqual([]);
});

it("refuses an Output Field Grader without exactly one of `equals` and `pattern`, or with a broken pattern", async () => {
  const made = await workspace({ workflows: { judge: JUDGE }, script: judged });
  const add = (grader: Record<string, unknown>) =>
    made.engine.addBenchmarkCase("answers", {
      id: "new",
      commit: made.base,
      inputs: { text: "hi" },
      grader: { type: "output-field", field: "ok", ...grader },
    });

  for (const grader of [{}, { equals: "yes", pattern: "y" }, { pattern: "(" }])
    await expect(add(grader)).rejects.toMatchObject({ code: "invalid-benchmark" });

  const saved = await add({ equals: "yes" });
  expect(saved.grader).toEqual({ type: "output-field", field: "ok", equals: "yes" });
  expect(saved.problems).toEqual([]);
});
