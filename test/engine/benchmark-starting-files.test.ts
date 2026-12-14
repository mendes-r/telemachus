import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import { openEngine, type BenchmarkRunRequest } from "../../src/engine/index.js";
import { benchmarkWorkspace, commit, git, WRITER, writesAnswer, type CaseFiles } from "../support/benchmark-fixture.js";
import { createFixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;

let open: Opened | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

/** Runs the Benchmark "answers" with the newest Workflow Version of the Writer on both sides. */
async function benchmarked({ engine, side }: Opened, more: Partial<BenchmarkRunRequest> = {}) {
  const request = { benchmark: "answers", baseline: await side(), candidate: await side(), k: 1, concurrency: 1 };
  return (await engine.startBenchmarkRun({ ...request, ...more })).done;
}

/** A Case that starts from its own files: the answer is to be written next to them. */
const PORTABLE: CaseFiles = {
  yaml: `
inputs: { text: "42" }
grader:
  type: command
  run: sh check/answer.sh
`,
  hidden: { "check/answer.sh": 'test "$(cat answer.txt)" = 42 && test -f notes/base.txt && test ! -e README.md\n' },
  start: { "notes/base.txt": "from the Starting Files\n" },
};

it("grades a Case that starts from its Starting Files, and records that it did", async () => {
  const opened = await workspace({ cases: { portable: PORTABLE } });

  const run = await benchmarked(opened);

  expect(run.status).toBe("finished");
  expect(run.trials.map((t) => [t.case, t.side, t.status, t.grade])).toEqual([
    ["portable", "baseline", "graded", 1],
    ["portable", "candidate", "graded", 1],
  ]);
  for (const trial of run.trials) {
    expect(trial.diff).toContain("+42");
    expect(trial.diff).not.toContain("notes/base.txt");
    expect(trial.diff).not.toContain("check/answer.sh");
  }
  expect(run.fromStartingFiles).toEqual(["portable"]);
  expect(run.validityNotes).toContain("Started from Starting Files, not a Workspace commit: portable.");
});

it("builds the Trial repository from the Starting Files alone, without Benchmarks and Run records", async () => {
  const systemPrompts: string[] = [];
  const look: CaseFiles = {
    yaml: PORTABLE.yaml,
    hidden: {
      "check/answer.sh": [
        'test "$(cat answer.txt)" = 42',
        "test ! -e .telemachus/benchmarks",
        "test ! -e .telemachus/runs",
        "test -f .telemachus/keep",
        "grep -q Portable AGENTS.md",
      ].join(" && "),
    },
    start: {
      "AGENTS.md": "Portable rules.\n",
      ".telemachus/keep": "kept\n",
      ".telemachus/runs/old.jsonl": "{}\n",
      ".telemachus/benchmarks/other/benchmark.yaml": "name: Other\n",
    },
  };
  const opened = await workspace({
    files: { "AGENTS.md": "Workspace rules.\n" },
    cases: { portable: look },
    script: () => {
      const [write, done] = writesAnswer();
      return [
        (messages: BaseMessage[]) => {
          systemPrompts.push(String(messages[0]!.content));
          return (write as (m: BaseMessage[]) => AIMessage)(messages);
        },
        done!,
      ];
    },
  });

  const run = await benchmarked(opened);

  expect(run.trials.map((t) => [t.grade, t.graderOutput])).toEqual([
    [1, expect.anything()],
    [1, expect.anything()],
  ]);
  expect(systemPrompts[0]).toContain("Portable rules.");
  expect(systemPrompts[0]).not.toContain("Workspace rules.");
});

const SOLVED = `diff --git a/answer.txt b/answer.txt
new file mode 100644
--- /dev/null
+++ b/answer.txt
@@ -0,0 +1 @@
+42
`;

const referenced = (patch: string): CaseFiles => ({
  ...PORTABLE,
  yaml: `${PORTABLE.yaml}reference:\n  patch: ${JSON.stringify(patch)}\n`,
});

it("checks a Grader on the untouched Starting Files, where it has to fail, and on them with the patch applied", async () => {
  const opened = await workspace({
    cases: {
      good: referenced(SOLVED),
      solved: { ...PORTABLE, start: { ...PORTABLE.start, "answer.txt": "42\n" } },
      wrong: referenced(SOLVED.replace("+42", "+41")),
    },
  });

  const check = await opened.engine.checkGraders("answers");

  expect(check.cases).toEqual([
    { case: "good", referenced: true, problems: [] },
    {
      case: "solved",
      referenced: false,
      problems: [
        "the Grader passes on the untouched Starting Files, so the Case is solved already or the Grader tests nothing",
      ],
    },
    { case: "wrong", referenced: true, problems: [expect.stringContaining("does not pass on the reference")] },
  ]);
});

it.each([
  [
    "both a commit and Starting Files",
    (head: string) => `commit: ${head}\n${PORTABLE.yaml}`,
    PORTABLE.start,
    "it declares both a commit and Starting Files in cases/portable.start/: keep one of the two",
  ],
  [
    "neither a commit nor Starting Files",
    () => PORTABLE.yaml,
    undefined,
    "it declares neither a commit nor Starting Files in cases/portable.start/: give it one of the two",
  ],
  [
    "a commit as the reference of Starting Files",
    (head: string) => `${PORTABLE.yaml}reference:\n  commit: ${head}\n`,
    PORTABLE.start,
    "a Case with Starting Files takes its reference as a patch, not a commit",
  ],
])("refuses a Case that declares %s", async (_, yaml, start, why) => {
  const opened = await workspace({ cases: { portable: PORTABLE } });
  const folder = ".telemachus/benchmarks/answers/cases";
  if (!start) rmSync(join(opened.ws.dir, folder, "portable.start"), { recursive: true });
  commit(opened.ws, { [`${folder}/portable.yaml`]: yaml(opened.base) });

  await expect(benchmarked(opened)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining(why),
  });
  expect((await opened.engine.benchmark("answers")).cases[0]!.problems).toContain(why);
});

/** Another project, with a history of its own, that the Benchmark folder of `from` is copied into and committed. */
async function copiedInto(from: Opened, files: Record<string, string> = {}) {
  const ws = createFixtureWorkspace({ "main.py": "print()\n", ".telemachus/workflows/writer.yaml": WRITER, ...files });
  const folder = ".telemachus/benchmarks/answers";
  cpSync(join(from.ws.dir, folder), join(ws.dir, folder), { recursive: true });
  commit(ws, {}, "copy the Benchmark");
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel(writesAnswer()),
  });
  const side = async () => ({ workflowId: "writer", version: (await engine.workflowVersions("writer"))[0]!.commit });
  const close = async () => {
    await engine.idle();
    await engine.close();
    ws.cleanup();
  };
  return { ws, engine, side, close };
}

it("runs a Benchmark folder copied into another Workspace unchanged", async () => {
  const opened = await workspace({ cases: { portable: { ...referenced(SOLVED) } } });
  const other = await copiedInto(opened);
  try {
    const request = { benchmark: "answers", baseline: await other.side(), candidate: await other.side(), k: 1 };

    const run = await (await other.engine.startBenchmarkRun(request)).done;

    expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);
    expect(run.unreferenced).toEqual([]);
  } finally {
    await other.close();
  }
});

it("refuses Starting Files that git ignores here, since the Trials would start without them", async () => {
  const opened = await workspace({ cases: { portable: PORTABLE } });
  const other = await copiedInto(opened, { ".gitignore": "notes/\n" });
  const file = ".telemachus/benchmarks/answers/cases/portable.start/notes/base.txt";
  try {
    const request = { benchmark: "answers", baseline: await other.side(), candidate: await other.side(), k: 1 };

    await expect(other.engine.startBenchmarkRun(request)).rejects.toMatchObject({
      code: "uncommitted-benchmark",
      message: expect.stringContaining(`git add -f`),
      problems: [file],
    });
    expect((await other.engine.benchmarks())[0]!.uncommitted).toEqual([file]);

    git(other.ws.dir, "add", "-f", file);
    git(other.ws.dir, "commit", "-q", "-m", "add the ignored Starting File");
    expect((await (await other.engine.startBenchmarkRun(request)).done).status).toBe("finished");
  } finally {
    await other.close();
  }
});

it("writes a Case that has Starting Files without a commit, and deletes them with it", async () => {
  const opened = await workspace();
  const { ws, engine } = opened;
  const folder = ".telemachus/benchmarks/answers/cases";
  // Put there first, as hidden files may be.
  ws.write({ [`${folder}/by-hand.start/notes/base.txt`]: "base\n" });
  const doc = { inputs: { text: "42" }, grader: { type: "command" as const, run: "false" } };

  // An empty commit, as a form that has none sends it, is none.
  const added = await engine.addBenchmarkCase("answers", { id: "by-hand", commit: "", ...doc });

  expect(added).toMatchObject({ startingFiles: ["notes/base.txt"], hidden: [], problems: [] });
  expect(added.commit).toBeUndefined();
  expect(parse(readFileSync(join(ws.dir, folder, "by-hand.yaml"), "utf8"))).toEqual(doc);
  expect(await engine.saveBenchmarkCase("answers", "by-hand", doc)).toEqual(added);
  await expect(engine.saveBenchmarkCase("answers", "by-hand", { ...doc, commit: "HEAD" })).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining("it declares both a commit and Starting Files"),
  });
  await expect(engine.addBenchmarkCase("answers", { id: "empty", ...doc })).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining("it declares neither a commit nor Starting Files"),
  });

  await engine.deleteBenchmarkCase("answers", "by-hand");
  expect(existsSync(join(ws.dir, folder, "by-hand.start"))).toBe(false);
});
