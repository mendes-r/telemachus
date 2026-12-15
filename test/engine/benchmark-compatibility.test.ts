import { afterEach, expect, it } from "vitest";
import {
  benchmarkWorkspace,
  commit,
  WRITER,
  type BenchmarkSetup,
  type CaseFiles,
} from "../support/benchmark-fixture.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
let opened: Opened | undefined;
const workspace = async (setup: BenchmarkSetup) => (opened = await benchmarkWorkspace(setup));
afterEach(async () => {
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

async function start(made: Opened, baseline = "writer", candidate = "other") {
  return made.engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: await made.side(baseline),
    candidate: await made.side(candidate),
    k: 1,
    concurrency: 1,
  });
}

/** The mismatches a refused start lists, having run nothing. */
async function refused(made: Opened, baseline?: string, candidate?: string): Promise<string[]> {
  const error = await start(made, baseline, candidate).then(
    () => expect.fail("the Benchmark Run started"),
    (e: { code: string; message: string; problems: string[] }) => e,
  );
  expect(error.code).toBe("incompatible-benchmark-run");
  for (const problem of error.problems) expect(error.message).toContain(problem);
  expect(made.models).toEqual([]);
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
  return error.problems;
}

const workflow = (inputs: string, extra = "") => `
name: Other
inputs:
${inputs}
steps:
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
${extra}`;

it("compares Workflow Versions of two different Workflows on the same Benchmark", async () => {
  const made = await workspace({
    workflows: {
      writer: WRITER,
      other: WRITER.replace("name: Writer", "name: Other").replace("id: write", "id: draft"),
    },
  });

  const run = await (await start(made)).done;

  expect(run).toMatchObject({
    status: "finished",
    baseline: { workflowId: "writer" },
    candidate: { workflowId: "other" },
  });
  expect(run.trials.map((t) => [t.side, t.grade])).toEqual([
    ["baseline", 1],
    ["candidate", 1],
  ]);
  const ran = await Promise.all(run.trials.map(async (t) => (await made.engine.getRun(t.runId!))!.workflowId));
  expect(ran).toEqual(["writer", "other"]);
});

it("refuses Workflows whose Run Inputs don't match the Benchmark's, listing each mismatch on each side", async () => {
  const made = await workspace({
    workflows: {
      writer: workflow("  - { name: words, type: string }"),
      other: workflow(
        "  - { name: text, type: number }\n  - { name: tone, type: string }\n  - { name: hint, type: string, required: false }",
      ),
    },
  });

  expect(await refused(made)).toEqual([
    'Baseline "writer": it does not declare the Benchmark\'s Run Input "text"',
    'Baseline "writer": it requires Run Input "words", which Benchmark Case "forty-two" does not give',
    'Candidate "other": its Run Input "text" is a number, and the Benchmark\'s is a string',
    'Candidate "other": it requires Run Input "tone", which Benchmark Case "forty-two" does not give',
  ]);
});

it("checks each Workflow as its Workflow Version has it, not as it is now", async () => {
  const made = await workspace({ workflows: { writer: WRITER, other: WRITER } });
  const old = await made.side("writer");
  commit(made.ws, { ".telemachus/workflows/writer.yaml": workflow("  - { name: words, type: string }") });

  const started = await made.engine.startBenchmarkRun({ benchmark: "answers", baseline: old, candidate: old, k: 1 });

  expect((await started.done).status).toBe("finished");
});

it("refuses a Workflow Version that can't be run, before anything is spent", async () => {
  const made = await workspace({
    workflows: { writer: WRITER, other: WRITER.replace("instruction: Write the file.", 'instruction: ""') },
  });

  expect(await refused(made)).toEqual([expect.stringMatching(/^Candidate "other": it can't be run: .*write/)]);
});

it("shows the same mismatches in the check before a start, with the Grader check, running nothing", async () => {
  const made = await workspace({
    workflows: { writer: WRITER, other: workflow("  - { name: words, type: string }"), fresh: WRITER },
  });
  const sides = { baseline: await made.side("writer"), candidate: await made.side("other") };
  made.ws.write({ ".telemachus/workflows/writer.yaml": WRITER.replace("Write the file.", "Write it.") });

  const check = await made.engine.checkGraders("answers", sides);

  expect(check.cases).toMatchObject([{ case: "forty-two", problems: [] }]);
  expect(check.mismatches).toEqual([
    'Baseline "writer": it has uncommitted changes in .telemachus/workflows/writer.yaml',
    'Candidate "other": it does not declare the Benchmark\'s Run Input "text"',
    'Candidate "other": it requires Run Input "words", which Benchmark Case "forty-two" does not give',
  ]);
  const never = await made.engine.checkGraders("answers", { candidate: { workflowId: "writer", version: "" } });
  expect(never.mismatches).toEqual(['Candidate "writer": "" is not a Workflow Version of Workflow "writer"']);
  expect((await made.engine.checkGraders("answers")).mismatches).toEqual([]);
  expect(made.models).toEqual([]);
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
});

const PARTS = `
name: Parts
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: Write the file.
    model: fast
    files: { write: true }
    skills: { required: [style] }
`;
const profile = (model: string, spare = "a") =>
  `profiles:\n  - { name: fast, provider: anthropic, model: ${model} }\n  - { name: spare, provider: anthropic, model: ${spare} }\n`;
const skillFile = (name: string) => `---\nname: ${name}\ndescription: How.\n---\nDo.\n`;
const parts = () =>
  workspace({
    workflows: { writer: PARTS },
    files: {
      ".telemachus/model-profiles.yaml": profile("small"),
      ".claude/skills/style/SKILL.md": skillFile("style"),
      ".claude/skills/style/reference.md": "notes",
      ".claude/skills/other/SKILL.md": skillFile("other"),
    },
  });

it.each([
  ["its Workflow file", ".telemachus/workflows/writer.yaml", PARTS.replace("Write the file.", "Write it.")],
  ["a declared skill", ".claude/skills/style/SKILL.md", skillFile("style") + "More.\n"],
  ["another file of a declared skill's folder", ".claude/skills/style/reference.md", "new notes"],
  ["an untracked file of a declared skill's folder", ".claude/skills/style/extra.sh", "exit 0\n"],
  ["a Model Profile it names", ".telemachus/model-profiles.yaml", profile("bigger")],
])("refuses a side with an uncommitted change to %s, and says to commit it", async (_, file, content) => {
  const made = await parts();
  const side = await made.side("writer");
  made.ws.write({ [file]: content });

  const refusal = made.engine.startBenchmarkRun({ benchmark: "answers", baseline: side, candidate: side, k: 1 });

  const named = file.endsWith("model-profiles.yaml") ? 'Model Profile "fast"' : file;
  await expect(refusal).rejects.toMatchObject({
    code: "uncommitted-workflow",
    message: expect.stringContaining("Commit"),
    problems: ["Baseline", "Candidate"].map((s) => `${s} "writer": it has uncommitted changes in ${named}`),
  });
  expect(made.models).toEqual([]);
  expect(await made.engine.listBenchmarkRuns()).toEqual([]);
});

it("starts when what is uncommitted is nothing either side uses", async () => {
  const made = await parts();
  const side = await made.side("writer");
  made.ws.write({
    ".claude/skills/other/SKILL.md": skillFile("other") + "More.\n",
    ".telemachus/model-profiles.yaml": profile("small", "b"),
    "notes.txt": "x",
  });

  const started = await made.engine.startBenchmarkRun({ benchmark: "answers", baseline: side, candidate: side, k: 1 });

  expect((await started.done).status).toBe("finished");
});

const fields = (name: string, last: string) => `
name: ${name}
inputs:
  - { name: text, type: string }
steps:
  - id: triage
    instruction: Triage.
    model: { name: m }
    output:
      fields:
        - { name: route, type: choice, options: [a, b] }
        - { name: verdict, type: choice, options: [approve, reject] }
    decidedBy: route
  - id: accept
    instruction: Accept.
    model: { name: m }
    output:
      fields:
        - { name: verdict, type: choice, options: [approve, reject] }
        - { name: ok, type: yes-no }
        - { name: size, type: number }
        - { name: tags, type: list }
  - id: refuse
    instruction: Refuse.
    model: { name: m }
${last}
transitions:
  - { from: triage, to: accept, when: [a] }
  - { from: triage, to: refuse, when: [b] }
`;

const expecting = (grader: string): CaseFiles => ({
  yaml: `inputs: { text: hi }\ngrader: { type: output-field, ${grader} }\n`,
});

it("refuses an Output Field Grader naming a field that not every ending Step declares, listing each", async () => {
  const made = await workspace({
    workflows: {
      writer: fields("Complete", "    output: { fields: [{ name: verdict, type: choice, options: [approve] }] }"),
      other: fields("Freeform", ""),
    },
    cases: { judged: expecting("field: verdict, equals: approve") },
  });

  // "triage" does not end the Workflow, so what it declares is not asked about.
  expect(await refused(made)).toEqual([
    'Candidate "other": Step "refuse" can end it and declares no Output field "verdict" (Benchmark Case "judged")',
  ]);
});

it("refuses an expected value or pattern that the field could never match", async () => {
  const only = (field: string) => `
name: Judge
inputs:
  - { name: text, type: string }
steps:
  - id: judge
    instruction: Judge.
    model: { name: m }
    output:
      fields:
        - ${field}
`;
  const all = only(
    [
      "{ name: verdict, type: choice, options: [approve, reject] }",
      "{ name: ok, type: yes-no }",
      "{ name: size, type: number }",
      "{ name: tags, type: list }",
    ].join("\n        - "),
  );
  const made = await workspace({
    workflows: { writer: all, other: all },
    cases: {
      "a-option": expecting("field: verdict, equals: maybe"),
      "b-yesno": expecting("field: ok, equals: maybe"),
      "c-number": expecting("field: size, equals: large"),
      "d-pattern": expecting('field: size, pattern: "3"'),
      "e-list": expecting("field: tags, equals: x"),
    },
  });

  expect(await refused(made, "writer", "writer")).toEqual(
    ["Baseline", "Candidate"].flatMap((side) =>
      [
        'Output field "verdict" of Step "judge" can never be "maybe" (Benchmark Case "a-option")',
        'Output field "ok" of Step "judge" can never be "maybe" (Benchmark Case "b-yesno")',
        'Output field "size" of Step "judge" can never be "large" (Benchmark Case "c-number")',
        'Output field "size" of Step "judge" is a number, and only text takes a pattern (Benchmark Case "d-pattern")',
        'Output field "tags" of Step "judge" is a list, which an Output Field Grader can\'t compare (Benchmark Case "e-list")',
      ].map((why) => `${side} "writer": ${why}`),
    ),
  );
});
