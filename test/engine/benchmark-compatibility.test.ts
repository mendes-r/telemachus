import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { WorkspaceGit } from "../../src/engine/workspace-git.js";
import {
  benchmarkWorkspace,
  WRITER,
  type BenchmarkSetup,
  type CaseFiles,
  measureOne,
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

async function start(made: Opened, workflowId = "writer") {
  return measureOne(made.engine, { workflowId, k: 1, concurrency: 1, keepTrialRepositories: true });
}

/** The mismatches a refused start lists, having run nothing. */
async function refused(made: Opened, workflowId?: string, code = "incompatible-measurement"): Promise<string[]> {
  const error = await start(made, workflowId).then(
    () => expect.fail("the Measurement started"),
    (e: { code: string; message: string; problems: string[] }) => e,
  );
  expect(error.code).toBe(code);
  for (const problem of error.problems) expect(error.message).toContain(problem);
  expect(made.models).toEqual([]);
  expect(await made.engine.listMeasurements()).toEqual([]);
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

it("measures any Workflow whose Run Inputs its Benchmark's Cases fit", async () => {
  const made = await workspace({
    workflows: {
      writer: WRITER,
      other: WRITER.replace("name: Writer", "name: Other").replace("id: write", "id: draft"),
    },
  });

  for (const workflowId of ["writer", "other"]) {
    const run = await (await start(made, workflowId)).done;

    expect(run).toMatchObject({ status: "finished", measured: { workflowId } });
    expect(run.trials.map((t) => t.grade)).toEqual([1]);
    expect((await made.engine.getRun(run.trials[0]!.runId!))!.workflowId).toBe(workflowId);
  }
});

it("refuses a Workflow whose Run Inputs its Benchmark's Cases don't fit, listing each", async () => {
  const made = await workspace({
    workflows: {
      writer: workflow("  - { name: words, type: string }"),
      other: workflow(
        "  - { name: text, type: number }\n  - { name: tone, type: string }\n  - { name: hint, type: string, required: false }",
      ),
    },
  });

  // No Case fits, so nothing could be measured: each Case says why.
  expect(await refused(made, "writer")).toEqual([
    'Workflow "writer": Benchmark Case "forty-two" can\'t be given its Run Inputs: Input "words" is required; Input "text" is not declared by the Workflow',
  ]);
  expect(await refused(made, "other")).toEqual([
    'Workflow "other": Benchmark Case "forty-two" can\'t be given its Run Inputs: Input "text" must be a number; Input "tone" is required',
  ]);
});

it("checks each Workflow as its working copy has it now, committed or not", async () => {
  const made = await workspace({ workflows: { writer: WRITER, other: WRITER } });
  made.ws.write({ ".telemachus/workflows/writer.yaml": workflow("  - { name: words, type: string }") });

  const refusal = start(made, "writer");

  await expect(refusal).rejects.toMatchObject({ code: "incompatible-measurement" });
});

it("refuses a Workflow Version that can't be run, before anything is spent", async () => {
  const made = await workspace({
    workflows: { writer: WRITER, other: WRITER.replace("instruction: Write the file.", 'instruction: ""') },
  });

  expect(await refused(made, "other")).toEqual([expect.stringMatching(/^Workflow "other": it can't be run: .*write/)]);
});

it("shows the mismatches in the check before a start, with the Grader check, running nothing", async () => {
  const made = await workspace({ workflows: { writer: WRITER, other: WRITER.replace("Write the file.", "Write.") } });
  const side = await made.side("writer");
  made.ws.write({ ".telemachus/workflows/writer.yaml": WRITER.replace("Write the file.", "Write it.") });

  const check = await made.engine.checkGraders("writer", { setup: side });

  expect(check.cases).toMatchObject([{ case: "forty-two", problems: [] }]);
  expect(check.uncommitted).toEqual([".telemachus/workflows/writer.yaml"]);
  expect(check.mismatches).toEqual([]);
  const never = await made.engine.checkGraders("writer", { setup: { workflowId: "nothing" } });
  expect(never.mismatches).toEqual(['Workflow "nothing": No Workflow "nothing" in this Workspace']);
  expect((await made.engine.checkGraders("writer")).mismatches).toEqual([]);
  expect(made.models).toEqual([]);
  expect(await made.engine.listMeasurements()).toEqual([]);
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
])("measures a Setup with an uncommitted change to %s, and says so in the check", async (_, file, content) => {
  const made = await parts();
  const side = await made.side("writer");
  made.ws.write({ [file]: content });

  const check = await made.engine.checkGraders("writer", { setup: side });
  const started = await measureOne(made.engine, { setup: side, k: 1 });

  const named = file.endsWith("model-profiles.yaml") ? 'Model Profile "fast"' : file;
  expect(check.uncommitted).toEqual([named]);
  const run = await started.done;
  expect(run.status).toBe("finished");
  expect(run.measured!.version).toBeUndefined();
});

it("starts when what is uncommitted is nothing either side uses", async () => {
  const made = await parts();
  const side = await made.side("writer");
  made.ws.write({
    ".claude/skills/other/SKILL.md": skillFile("other") + "More.\n",
    ".telemachus/model-profiles.yaml": profile("small", "b"),
    "notes.txt": "x",
  });

  const started = await measureOne(made.engine, { setup: side, k: 1 });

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
  expect(await refused(made, "other")).toEqual([
    'Workflow "other": Step "refuse" can end it and declares no Output field "verdict" (Benchmark Case "judged")',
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

  expect(await refused(made, "writer")).toEqual(
    ["Workflow"].flatMap((side) =>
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

it("refuses a Workflow whose Parallel Paths change files where git is too old to merge them", async () => {
  const step = (id: string) => `  - { id: ${id}, instruction: Do it., model: { name: m }, files: { write: true } }`;
  const made = await workspace({
    workflows: {
      writer: [
        "name: Writer",
        "inputs: [{ name: text, type: string }]",
        "steps:",
        ...["triage", "security", "style", "report"].map(step),
        "transitions:",
        "  - { from: triage, to: security }",
        "  - { from: triage, to: style }",
        "  - { from: security, to: report }",
        "  - { from: style, to: report }",
      ].join("\n"),
    },
  });

  vi.spyOn(WorkspaceGit.prototype, "canMerge").mockResolvedValue(false);
  onTestFinished(() => void vi.restoreAllMocks());
  expect(await refused(made)).toEqual(['Workflow "writer": Parallel Paths that change files need git 2.38 or newer']);
});
