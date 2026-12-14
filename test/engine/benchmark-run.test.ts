import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type BenchmarkRunRequest, type RunEvent } from "../../src/engine/index.js";
import {
  ANSWER_CASE,
  benchmarkWorkspace,
  commit,
  git,
  toolCall,
  WRITER,
  writesAnswer,
  benchmarkFiles,
  type CaseFiles,
} from "../support/benchmark-fixture.js";
import { createFixtureWorkspace, fixtureServer } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

it("runs one Trial per side on a Case in a repository of its own, grades each and keeps its diff", async () => {
  const { ws, engine, side } = await workspace();

  const started = await engine.startBenchmarkRun({
    benchmark: "answers",
    baseline: await side(),
    candidate: await side(),
    k: 1,
    concurrency: 1,
    // Keeps the two sides in their order.
  });
  const run = await started.done;

  expect(run).toMatchObject({ status: "finished", benchmark: "answers", k: 1 });
  expect(run.benchmarkCommit).toBe(git(ws.dir, "rev-parse", "HEAD"));
  expect(run.trials.map((t) => [t.case, t.side, t.status, t.grade])).toEqual([
    ["forty-two", "baseline", "graded", 1],
    ["forty-two", "candidate", "graded", 1],
  ]);
  for (const trial of run.trials) {
    expect(trial.diff).toContain("+42");
    expect(trial.diff).not.toContain("check/answer.sh");
    expect((await engine.getRun(trial.runId!))!.trial).toMatchObject({ benchmarkRunId: run.id });
  }
  expect(await engine.getBenchmarkRun(run.id)).toEqual(run);
  expect((await engine.listBenchmarkRuns()).map((r) => r.id)).toEqual([run.id]);
  // Trial repositories are deleted, no branch is made, and the Workspace's working copy is untouched.
  expect(readdirSync(join(ws.dir, ".telemachus/trials")).filter((n) => n !== ".gitignore")).toEqual([]);
  expect(git(ws.dir, "branch", "--format=%(refname:short)")).toBe("main");
  expect(git(ws.dir, "status", "--porcelain")).toBe("");
  expect(existsSync(join(ws.dir, "answer.txt"))).toBe(false);
});

/** Runs the Benchmark with the newest Workflow Version of one Workflow on both sides. */
async function benchmarked(opened: NonNullable<typeof open>, more: Partial<BenchmarkRunRequest> = {}) {
  const { engine, side } = opened;
  const request = {
    benchmark: "answers",
    baseline: more.baseline ?? (await side()),
    candidate: more.candidate ?? (await side()),
    k: 1,
    concurrency: 1,
    ...more,
  };
  return (await engine.startBenchmarkRun(request)).done;
}

const graded = (run: string, more: Partial<CaseFiles> = {}): CaseFiles => ({
  yaml: `
inputs: { text: "42" }
grader:
  type: command
  run: ${JSON.stringify(run)}
`,
  ...more,
});

it("grades with exit code 0 as pass and any other as fail, unless the last line of output states a score", async () => {
  const opened = await workspace({
    cases: {
      "a-pass": graded("test -f answer.txt && echo fine"),
      "b-fail": graded("echo broken >&2; exit 3"),
      "c-score": graded(`echo checking; echo '{"score": 0.25}'; exit 1`),
      "d-out-of-range": graded(`test -f answer.txt && echo '{"score": 7}'`),
      "e-score-not-last": graded(`test -f answer.txt && echo '{"score": 0.5}' && echo after`),
    },
  });

  const run = await benchmarked(opened);

  const baseline = run.trials.filter((t) => t.side === "baseline");
  expect(baseline.map((t) => [t.case, t.status, t.grade])).toEqual([
    ["a-pass", "graded", 1],
    ["b-fail", "graded", 0],
    ["c-score", "graded", 0.25],
    ["d-out-of-range", "graded", 1],
    ["e-score-not-last", "graded", 1],
  ]);
  expect(baseline[1]!.graderOutput).toContain("broken");
  expect(baseline[2]!.graderOutput).toContain("checking");
});

it("runs the Grader's setup first and ends a Grader that runs past its timeout", async () => {
  const opened = await workspace({
    cases: {
      "a-setup": {
        yaml: `inputs: { text: "42" }\ngrader: { type: command, setup: echo ready > ready, run: test -f ready && test -f answer.txt }\n`,
      },
      "b-hangs": {
        yaml: `inputs: { text: "42" }\ngrader: { type: command, run: "test -f answer.txt || exit 1; echo started; sleep 30", timeoutSeconds: 0.5 }\n`,
      },
    },
  });

  const run = await benchmarked(opened);

  expect(run.trials.map((t) => t.grade)).toEqual([1, 1, 0, 0]);
  expect(run.trials[2]!.graderOutput).toContain("started");
  expect(run.trials[2]!.graderOutput).toContain("timed out after 0.5s");
});

it("refuses a Benchmark with uncommitted files, naming them, and starts nothing", async () => {
  const opened = await workspace();
  opened.ws.write({
    ".telemachus/benchmarks/answers/cases/forty-two/check/answer.sh": "exit 0\n",
    ".telemachus/benchmarks/answers/cases/new.yaml": "commit: HEAD\n",
  });

  expect(await opened.engine.benchmarks()).toEqual([
    {
      id: "answers",
      name: "Answers",
      cases: ["forty-two", "new"],
      uncommitted: [
        ".telemachus/benchmarks/answers/cases/forty-two/check/answer.sh",
        ".telemachus/benchmarks/answers/cases/new.yaml",
      ],
    },
  ]);
  await expect(benchmarked(opened)).rejects.toMatchObject({
    code: "uncommitted-benchmark",
    message: expect.stringContaining("cases/new.yaml"),
    problems: expect.arrayContaining([".telemachus/benchmarks/answers/cases/new.yaml"]),
  });
  expect(await opened.engine.listBenchmarkRuns()).toEqual([]);
});

it("refuses a Benchmark that can't be read, and a side that is not a Workflow Version", async () => {
  const opened = await workspace({
    workflows: { writer: WRITER, fresh: WRITER },
    cases: { bad: { yaml: "inputs: { other: 1 }\ngrader: { type: command, run: exit 0 }\n" } },
  });
  await expect(benchmarked(opened)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining('Input "other" is not declared'),
  });

  commit(opened.ws, { ".telemachus/benchmarks/answers/cases/bad.yaml": `commit: ${opened.base}\n${ANSWER_CASE.yaml}` });
  const head = git(opened.ws.dir, "rev-parse", "HEAD");
  await expect(benchmarked(opened, { candidate: { workflowId: "writer", version: head } })).rejects.toMatchObject({
    code: "unknown-workflow-version",
  });
  await expect(benchmarked(opened, { benchmark: "none" })).rejects.toMatchObject({ code: "unknown-benchmark" });
});

it("keeps the validity notes in the Benchmark Run record", async () => {
  const opened = await workspace();

  const { id } = await benchmarked(opened);

  expect((await opened.engine.getBenchmarkRun(id))!.validityNotes).toEqual([
    "Passed by every Trial on both sides, so they can show no difference: forty-two.",
    "Without a reference, so nothing shows they can be solved: forty-two.",
    "Operator Questions in Trials went unanswered.",
    "Approval Guards were approved automatically.",
    "Trials had no git history.",
  ]);
});

const breaker = (limits: string) => `
name: Writer
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
    shell: true
${limits}
`;
/** Leaves a file git can't read. */
const breaks = () => toolCall("run_command", { command: "echo x > locked && chmod 000 locked" });
const writes = () => toolCall("write_file", { path: "answer.txt", content: "42" });

it.each([
  { outcome: "succeeded", limits: "", script: () => [breaks(), writes(), new AIMessage("done")], grade: 1 },
  { outcome: "failed", limits: "maxTurns: 1", script: () => [breaks()], grade: 0, errorKind: "failed" },
  {
    outcome: "ran out of attempts",
    limits: "    output: { fields: [{ name: verdict, type: text }] }\nmaxAttempts: 1",
    script: () => [breaks(), toolCall("extract", { verdict: 7 })],
    grade: 0,
    errorKind: "exhausted",
  },
])(
  "grades a Trial that damaged its own repository by how its Run ended: $outcome",
  async ({ limits, script, grade, errorKind }) => {
    const opened = await workspace({ workflows: { writer: breaker(limits) }, script });

    const run = await benchmarked(opened);

    expect(run.trials.map((t) => [t.status, t.grade, t.errorKind, t.retried])).toEqual([
      ["graded", grade, errorKind, undefined],
      ["graded", grade, errorKind, undefined],
    ]);
    // What it changed can no longer be told, and the record says why.
    expect(run.trials[0]!.diff).toBeUndefined();
    expect(run.trials[0]!.diffError).toContain("Permission denied");
  },
);

const SNOOP = `
name: Snoop
inputs:
  - { name: text, type: string }
steps:
  - id: look
    instruction: Look around.
    model: { name: m }
    shell: true
`;

const SNOOPING = [
  "git log --all --format=%H%x20%P",
  "git show --all --name-only --format=",
  "git cat-file --batch-all-objects --batch",
  "ls .telemachus .telemachus/benchmarks .telemachus/runs",
  "git for-each-ref; git stash list; git remote -v",
];

it("seals a Trial: one commit with no parent, and no Benchmark files, Run records or other branches", async () => {
  const opened = await workspace({
    workflows: { snoop: SNOOP },
    // Committed history a Trial must not see: an earlier solution on another branch.
    files: { ".telemachus/runs/old.txt": "OLD-RUN-RECORD\n" },
    cases: { one: graded("exit 1", { hidden: { "check/secret.sh": "echo HIDDEN-TEST\n" } }) },
    script: () => [...SNOOPING.map((command) => toolCall("run_command", { command })), new AIMessage("seen")],
  });
  git(opened.ws.dir, "checkout", "-q", "-b", "telemachus/run-earlier");
  commit(opened.ws, { "solution.txt": "EARLIER-SOLUTION\n" });
  git(opened.ws.dir, "checkout", "-q", "main");

  const run = await benchmarked(opened, {
    baseline: await opened.side("snoop"),
    candidate: await opened.side("snoop"),
  });

  const record = (await opened.engine.getRun(run.trials[0]!.runId!))!;
  const results = record.events.flatMap((e: RunEvent) => (e.type === "tool-call" ? [e.result] : []));
  const [log, show, objects, listing, refs] = results as [string, string, string, string, string];
  // One line: a commit hash, and no parent after it.
  expect(log).toMatch(/^[0-9a-f]{40} \nExit code: 0$/);
  expect(show).toContain("README.md");
  expect(show).not.toContain(".telemachus/benchmarks");
  expect(objects).not.toContain("HIDDEN-TEST");
  expect(objects).not.toContain("EARLIER-SOLUTION");
  expect(objects).not.toContain("OLD-RUN-RECORD");
  expect(listing).toMatch(/benchmarks.*No such file/);
  expect(listing).toMatch(/runs.*No such file/);
  expect(refs.split("\n").filter((l) => l.includes("refs/"))).toHaveLength(1);
});

const REVIEWED = `
name: Reviewed
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: OLD-INSTRUCTION
    model: fast
    files: { write: true }
    skills: { required: [style], available: [] }
`;

const skill = (body: string) => `---\nname: style\ndescription: How to write.\n---\n${body}\n`;
const profiles = (model: string) => `profiles:\n  - { name: fast, provider: anthropic, model: ${model} }\n`;

it("lays the Workflow Version's Workflow, skills and Model Profiles over the Case commit, and keeps its AGENTS.md and MCP config", async () => {
  const models: string[] = [];
  const seen: string[] = [];
  let script = writesAnswer;
  const opened = await workspace({
    workflows: { reviewed: REVIEWED },
    files: {
      "AGENTS.md": "CASE-AGENTS\n",
      ".mcp.json": JSON.stringify({ mcpServers: { case: fixtureServer("echo") } }),
      // The Case commit has the skill elsewhere, where a Run would pick it first.
      ".agents/skills/style/SKILL.md": skill("CASE-SKILL"),
      ".telemachus/model-profiles.yaml": profiles("case-model"),
    },
    script: () => script(),
  });
  const { ws, engine } = opened;
  git(ws.dir, "rm", "-q", "-r", ".agents");
  commit(ws, {
    "AGENTS.md": "NEWER-AGENTS\n",
    ".claude/skills/style/SKILL.md": skill("VERSION-SKILL"),
    ".claude/skills/style/extra.txt": "EXTRA\n",
    ".telemachus/model-profiles.yaml": profiles("version-model"),
    ".telemachus/workflows/reviewed.yaml": REVIEWED.replace("OLD-INSTRUCTION", "VERSION-INSTRUCTION"),
  });
  const version = await opened.side("reviewed");
  // Changed after the version, committed and not: a Trial must see neither.
  commit(ws, { ".claude/skills/style/SKILL.md": skill("LATER-SKILL") });
  ws.write({ ".telemachus/workflows/reviewed.yaml": "nonsense" });
  git(ws.dir, "checkout", "-q", ".telemachus/workflows/reviewed.yaml");
  script = () => [
    (messages: BaseMessage[]) => {
      seen.push(messages.map((m) => String(m.content)).join("\n"));
      return toolCall("write_file", { path: "answer.txt", content: "42" });
    },
    new AIMessage("done"),
  ];

  const run = await (
    await engine.startBenchmarkRun({
      benchmark: "answers",
      baseline: version,
      candidate: version,
      k: 1,
      concurrency: 1,
      keepTrialRepositories: true,
    })
  ).done;

  expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);
  const prompt = seen[0]!;
  for (const text of ["CASE-AGENTS", "VERSION-INSTRUCTION", "VERSION-SKILL"]) expect(prompt).toContain(text);
  for (const text of ["NEWER-AGENTS", "CASE-SKILL", "LATER-SKILL", "OLD-INSTRUCTION"])
    expect(prompt).not.toContain(text);
  const record = (await engine.getRun(run.trials[0]!.runId!))!;
  models.push(...Object.values(record.models!).map((m) => m.model));
  expect(models).toEqual(["version-model"]);
  expect(record.workflowVersion).toBe(version.version);

  const kept = join(ws.dir, run.trials[0]!.repository!);
  expect(readFileSync(join(kept, ".claude/skills/style/extra.txt"), "utf8")).toBe("EXTRA\n");
  expect(existsSync(join(kept, ".agents/skills/style"))).toBe(false);
  expect(readFileSync(join(kept, ".mcp.json"), "utf8")).toContain('"case"');
  expect(git(kept, "rev-list", "--all", "--count")).toBe("1");
  expect(git(ws.dir, "status", "--porcelain")).toBe("");
});

const GUARDED = `
name: Guarded
inputs:
  - { name: text, type: string }
steps:
  - id: ask
    instruction: Ask first.
    model: { name: m }
    questions: true
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
transitions:
  - { from: ask, to: write, guard: { type: operator-approval } }
`;

it("runs a Trial unattended: questions go unanswered and Guards are approved by the Benchmark Run", async () => {
  let step = 0;
  const opened = await workspace({
    workflows: { guarded: GUARDED },
    // One model per Step, in order.
    script: () =>
      step++ % 2 === 0
        ? [toolCall("ask_operator", { question: "Which number?" }), new AIMessage("42")]
        : [toolCall("write_file", { path: "answer.txt", content: "42" }), new AIMessage("done")],
  });

  const run = await benchmarked(opened, {
    baseline: await opened.side("guarded"),
    candidate: await opened.side("guarded"),
  });

  expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);
  const record = (await opened.engine.getRun(run.trials[0]!.runId!))!;
  expect(record.status).toBe("succeeded");
  expect(record.approvals).toMatchObject([{ step: "ask", decision: "approved", by: "benchmark-run" }]);
  expect(record.questions).toMatchObject([{ question: "Which number?", outcome: "no-operator" }]);
  expect(record.events.map((e) => e.type)).not.toContain("run-paused");
  await expect(opened.engine.setRunAnswering(record.id, true)).rejects.toMatchObject({ code: "run-is-trial" });
});

it("leaves Trials out of the Run list, pending approvals and Performance", async () => {
  const opened = await workspace();
  const published: number[] = [];
  opened.engine.onRunsChange((runs) => published.push(runs.length));

  const run = await benchmarked(opened);
  await opened.engine.idle();

  expect(await opened.engine.listRuns()).toEqual([]);
  expect(await opened.engine.pendingApprovals()).toEqual([]);
  expect((await opened.engine.performance()).runs).toEqual([]);
  expect(published.every((n) => n === 0)).toBe(true);
  // Still there by id, for the Run view.
  expect(await opened.engine.runWorkflow(run.trials[0]!.runId!)).toMatchObject({
    workflow: { name: "Writer" },
    changedSince: false,
  });
});

const TOOLED = `
name: Tooled
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
    mcpTools: [{ server: case, tool: echo }]
`;

it("starts the MCP servers the Case commit configures, not the ones the Workspace configures now", async () => {
  const opened = await workspace({
    workflows: { tooled: TOOLED },
    files: { ".mcp.json": JSON.stringify({ mcpServers: { case: fixtureServer("echo") } }) },
  });
  commit(opened.ws, { ".mcp.json": JSON.stringify({ mcpServers: {} }) });

  const run = await benchmarked(opened, {
    baseline: await opened.side("tooled"),
    candidate: await opened.side("tooled"),
  });

  expect(run.trials.map((t) => [t.error, t.grade])).toEqual([
    [undefined, 1],
    [undefined, 1],
  ]);
});

const NUMBERED = `
name: Numbered
inputs:
  - { name: text, type: string }
maxAttempts: 1
steps:
  - id: count
    instruction: Count.
    model: { name: m }
    output: { fields: [{ name: total, type: number }] }
`;

it("cancels a Trial whose Step ran out of attempts, since nothing will resume it", async () => {
  const opened = await workspace({
    workflows: { numbered: NUMBERED },
    script: () => [toolCall("extract", { total: "many" })],
  });

  const run = await benchmarked(opened, {
    baseline: await opened.side("numbered"),
    candidate: await opened.side("numbered"),
  });

  expect(run.trials.map((t) => t.status)).toEqual(["graded", "graded"]);
  expect((await opened.engine.getRun(run.trials[0]!.runId!))!.status).toBe("cancelled");
});

it("works when the Workspace is a folder of its repository", async () => {
  const ws = createFixtureWorkspace({
    "outside.txt": "OUTSIDE\n",
    "space/README.md": "hello\n",
    "space/.telemachus/workflows/writer.yaml": WRITER,
  });
  const dir = join(ws.dir, "space");
  const files = benchmarkFiles(git(ws.dir, "rev-parse", "HEAD"), { "forty-two": ANSWER_CASE });
  commit(ws, Object.fromEntries(Object.entries(files).map(([path, content]) => [`space/${path}`, content])));
  const engine = await openEngine({
    workspaceDir: dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel(writesAnswer()),
    random: () => 0.999999,
  });
  open = { ws, engine } as NonNullable<typeof open>;
  const version = { workflowId: "writer", version: (await engine.workflowVersions("writer"))[0]!.commit };

  const run = await (
    await engine.startBenchmarkRun({
      benchmark: "answers",
      baseline: version,
      candidate: version,
      k: 1,
      concurrency: 1,
      keepTrialRepositories: true,
    })
  ).done;

  expect(run.trials.map((t) => [t.error, t.grade])).toEqual([
    [undefined, 1],
    [undefined, 1],
  ]);
  const kept = join(dir, run.trials[0]!.repository!);
  expect(existsSync(join(kept, "README.md"))).toBe(true);
  expect(existsSync(join(kept, "outside.txt"))).toBe(false);
});

it("fails a Benchmark Run that a stopped Telemachus left going, and removes its Trial repositories", async () => {
  const opened = await workspace();
  const dir = join(opened.ws.dir, ".telemachus/benchmark-runs");
  const repository = join(opened.ws.dir, ".telemachus/trials/lost");
  mkdirSync(dir, { recursive: true });
  mkdirSync(repository, { recursive: true });
  writeFileSync(
    join(dir, "stale.json"),
    JSON.stringify({
      id: "stale",
      status: "running",
      pid: process.pid,
      startedAt: "2026-01-01T00:00:00.000Z",
      keepTrialRepositories: false,
      trials: [{ case: "forty-two", side: "baseline", status: "running", repository: ".telemachus/trials/lost" }],
    }),
  );

  const reopened = await openEngine({ workspaceDir: opened.ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });

  expect(await reopened.getBenchmarkRun("stale")).toMatchObject({
    status: "failed",
    trials: [{ status: "ungraded", error: expect.stringContaining("stopped") }],
  });
  expect(existsSync(repository)).toBe(false);
  await reopened.close();
});

it("settles when the engine is closed in the middle of a Benchmark Run, and starts no more Trials", async () => {
  const opened = await workspace();
  const side = await opened.side();
  const request = { benchmark: "answers", baseline: side, candidate: side, k: 1, concurrency: 1 };
  const started = await opened.engine.startBenchmarkRun(request);

  await opened.engine.close();
  const run = await started.done;
  await opened.engine.idle();

  expect(run.trials.map((t) => t.status)[1]).toBe("waiting");
});

it("gives a Trial's Step no skill that the Trial has pointed out of its Trial repository", async () => {
  const skill = (body: string) => `---\nname: tidy\ndescription: Tidies\n---\n${body}\n`;
  const outside = join(mkdtempSync(join(tmpdir(), "telemachus-outside-")), "SKILL.md");
  writeFileSync(outside, skill("OUTSIDE-SECRET"));
  const linking = `
name: Linker
inputs:
  - { name: text, type: string }
steps:
  - { id: link, instruction: Link it., model: { name: m }, shell: true }
  - { id: use, instruction: Use it., model: { name: m }, skills: { required: [tidy] } }
transitions:
  - { from: link, to: use }
contextBounds:
  - { id: g, steps: [link, use] }
`;
  const opened = await workspace({
    workflows: { writer: linking },
    files: { ".claude/skills/tidy/SKILL.md": skill("INSIDE") },
    script: () => [
      toolCall("run_command", { command: `ln -sf ${outside} .claude/skills/tidy/SKILL.md` }),
      new AIMessage("linked"),
      new AIMessage("used"),
    ],
  });

  await benchmarked(opened);

  expect(opened.models.length).toBeGreaterThan(0);
  expect(JSON.stringify(opened.models.flatMap((m) => m.calls.map((c) => c.messages)))).not.toContain("OUTSIDE-SECRET");
});

it("keeps the diff of a Trial that removed its own .git", async () => {
  const opened = await workspace({
    workflows: { writer: breaker("") },
    script: () => [
      toolCall("run_command", { command: "rm -rf .git" }),
      toolCall("write_file", { path: "answer.txt", content: "42" }),
      new AIMessage("done"),
    ],
  });

  const run = await benchmarked(opened);

  expect(run.trials.map((t) => t.diffError)).toEqual([undefined, undefined]);
  for (const trial of run.trials) expect(trial.diff).toContain("+42");
});

it("takes the diff of a Trial that made its repository read-only, and removes it", async () => {
  const opened = await workspace({
    workflows: { writer: breaker("") },
    script: () => [
      toolCall("run_command", {
        command: "git config core.fsmonitor false; mkdir d; echo 42 > answer.txt; chmod -R 500 .git d .",
      }),
      new AIMessage("done"),
    ],
  });

  const run = await benchmarked(opened);

  expect(run.status).toBe("finished");
  expect(run.trials.map((t) => [t.grade, t.diffError])).toEqual([
    [1, undefined],
    [1, undefined],
  ]);
  expect(readdirSync(join(opened.ws.dir, ".telemachus/trials")).filter((n) => !n.startsWith("."))).toEqual([]);
});
