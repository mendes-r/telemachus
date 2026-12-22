import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type RunEvent } from "../../src/engine/index.js";
import {
  ANSWER_CASE,
  BENCHMARK,
  benchmarkWorkspace,
  commit,
  onBranch,
  git,
  toolCall,
  WRITER,
  writesAnswer,
  benchmarkFiles,
  type CaseFiles,
  measureOne,
  type MeasureOneRequest,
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

it("runs one Trial on a Case in a repository of its own, grades each and keeps its diff", async () => {
  const { ws, engine, side } = await workspace();

  const started = await measureOne(engine, {
    setup: await side(),
    k: 1,
    concurrency: 1,
    // Keeps the two sides in their order.
  });
  const run = await started.done;

  expect(run).toMatchObject({ status: "finished", k: 1 });
  // The commit of the Benchmarks branch it was read from; its summary was saved on the branch after.
  git(ws.dir, "merge-base", "--is-ancestor", run.benchmarkCommit, "telemachus/benchmarks");
  expect(run.trials.map((t) => [t.case, t.status, t.grade])).toEqual([["forty-two", "graded", 1]]);
  for (const trial of run.trials) {
    expect(trial.diff).toContain("+42");
    expect(trial.diff).not.toContain("check/answer.sh");
    // Its Run record is deleted with its repository: the summary keeps what is worth keeping.
    expect(trial.runId).toBeUndefined();
  }
  expect(await engine.getMeasurement(run.id)).toEqual(run);
  expect((await engine.listMeasurements()).map((r) => r.id)).toEqual([run.id]);
  // Trial repositories are deleted, no branch but the Benchmarks one is made, and the Workspace's working copy is untouched.
  expect(readdirSync(join(ws.dir, ".telemachus/trials")).filter((n) => n !== ".gitignore")).toEqual([]);
  expect(git(ws.dir, "branch", "--format=%(refname:short)")).toBe("main\ntelemachus/benchmarks");
  // Only the summary a Comparison needs is kept, on the Benchmarks branch: nothing is left to commit.
  expect(git(ws.dir, "status", "--porcelain")).toBe("");
  expect(existsSync(join(ws.dir, "answer.txt"))).toBe(false);
});

/** Runs the Benchmark on the Workflow as it is now, "writer" unless `setup` names another. */
async function benchmarked(opened: NonNullable<typeof open>, more: Partial<MeasureOneRequest> = {}) {
  const { engine, side } = opened;
  const request = {
    setup: await side(),
    k: 1,
    concurrency: 1,
    ...more,
  };
  return (await measureOne(engine, request)).done;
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

  const baseline = run.trials;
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

  expect(run.trials.map((t) => t.grade)).toEqual([1, 0]);
  expect(run.trials[1]!.graderOutput).toContain("started");
  expect(run.trials[1]!.graderOutput).toContain("timed out after 0.5s");
});

it("refuses a Benchmark that can't be read, and a side that is not a Workflow", async () => {
  const opened = await workspace({
    workflows: { writer: WRITER, fresh: WRITER },
    cases: { bad: { yaml: "inputs: { other: 1 }\ngrader: { type: command, run: exit 0 }\n" } },
  });
  await expect(benchmarked(opened)).rejects.toMatchObject({
    // No Case fits the Workflow's Run Inputs, so nothing could be measured.
    code: "incompatible-measurement",
    message: expect.stringContaining('Input "other" is not declared'),
  });

  await onBranch(opened.ws, { "writer/cases/bad.yaml": `commit: ${opened.base}\n${ANSWER_CASE.yaml}` });
  await expect(benchmarked(opened, { setup: { workflowId: "nothing" } })).rejects.toMatchObject({
    code: "unknown-benchmark",
  });
});

it("keeps the validity notes in the Measurement record", async () => {
  const opened = await workspace();

  const { id } = await benchmarked(opened);

  expect((await opened.engine.getMeasurement(id))!.validityNotes).toEqual([
    "Passed by every Trial, so they can show no difference: forty-two.",
    "No reference solution, so nothing shows they can be solved: forty-two.",
    "Operator Questions in Trials were answered by the Simulated Operator, not a person.",
    "Approval Guards were approved automatically.",
    "Trials ran in a clone of the Workspace with its git history up to each Benchmark Case's commit, not in a worktree.",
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

const EARLIER = "telemachus/run-earlier";

/** The commands the Step of the next Trial runs; set once the Workspace's history is made. */
let snooping: string[] = [];

it("gives a Trial the Workspace's history up to the Case commit and nothing after it, where a Run's worktree would be", async () => {
  const opened = await workspace({
    workflows: { snoop: SNOOP },
    // Committed history a Trial must not see: an earlier solution on another branch.
    files: { ".telemachus/runs/old.txt": "OLD-RUN-RECORD\n" },
    cases: { one: graded("exit 1") },
    script: () => [...snooping.map((command) => toolCall("run_command", { command })), new AIMessage("seen")],
  });
  const { ws, base } = opened;
  git(ws.dir, "checkout", "-q", "-b", EARLIER);
  const solution = commit(ws, { "solution.txt": "EARLIER-SOLUTION\n" });
  git(ws.dir, "checkout", "-q", "main");
  commit(ws, { "after-the-case.txt": "LATER\n" }, "after the Case commit");
  const later = git(ws.dir, "rev-parse", "HEAD");
  // The Setup: a Workflow Version newer than the Case commit.
  commit(ws, { ".telemachus/workflows/snoop.yaml": `${SNOOP}\n# newer\n` }, "newer");
  const history = git(ws.dir, "rev-list", base);
  snooping = [
    "git log --format=%H",
    "git rev-list --all",
    "git for-each-ref --format='%(refname)'",
    "git branch --show-current",
    `git cat-file -e ${later}; echo later=$?; git cat-file -e ${solution}; echo solution=$?`,
    "git cat-file --batch-all-objects --batch-check",
    "git status --porcelain",
    "pwd; test -e .telemachus/runs; echo runs=$?; test -e .telemachus/benchmarks; echo benchmarks=$?",
  ];

  const run = await benchmarked(opened, { setup: await opened.side("snoop"), keepTrialRepositories: true });

  const trial = run.trials[0]!;
  const record = (await opened.engine.getRun(trial.runId!))!;
  const results = record.events.flatMap((e: RunEvent) => (e.type === "tool-call" ? [e.result] : []));
  const [log, all, refs, branch, cat, objects, status, where] = results as string[];
  const lines = (text: string) => text.replace(/\nExit code: 0$/, "").split("\n");
  expect(lines(log!).join("\n")).toBe(history);
  expect(lines(all!).sort()).toEqual(history.split("\n").sort());
  expect(lines(refs!)).toEqual([`refs/heads/telemachus/run-${trial.runId}`]);
  expect(lines(branch!)).toEqual([`telemachus/run-${trial.runId}`]);
  expect(cat).toMatch(/later=1\n.*solution=1/s);
  for (const id of [later, solution]) expect(objects).not.toContain(id);
  // The Setup's files are uncommitted changes, as a Run's own edits would be.
  expect(lines(status!)).toEqual([" M .telemachus/workflows/snoop.yaml"]);
  expect(where).toContain(`/.telemachus/worktrees/run-${trial.runId}\n`);
  expect(where).toContain("runs=1");
  expect(where).toContain("benchmarks=1");
  // Kept, it is moved out of reach of what still runs, and left as a link where it was.
  expect(existsSync(join(ws.dir, `.telemachus/worktrees/run-${trial.runId}/README.md`))).toBe(true);
  // What the Trial changed is no part of the Setup laid over it.
  expect(trial.diff).toBe("");
  // Its Run is kept apart from the Runs of Run mode.
  expect(await opened.engine.listRuns()).toEqual([]);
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

it("lays the Setup's Workflow, skills and Model Profiles over the Case commit, and keeps its AGENTS.md and MCP config", async () => {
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
  script = () => [
    (messages: BaseMessage[]) => {
      seen.push(messages.map((m) => String(m.content)).join("\n"));
      return toolCall("write_file", { path: "answer.txt", content: "42" });
    },
    new AIMessage("done"),
  ];

  const run = await (
    await measureOne(engine, {
      setup: version,
      k: 1,
      concurrency: 1,
      keepTrialRepositories: true,
    })
  ).done;

  expect(run.trials.map((t) => t.grade)).toEqual([1]);
  const prompt = seen[0]!;
  for (const text of ["CASE-AGENTS", "VERSION-INSTRUCTION", "VERSION-SKILL"]) expect(prompt).toContain(text);
  for (const text of ["NEWER-AGENTS", "CASE-SKILL", "OLD-INSTRUCTION"]) expect(prompt).not.toContain(text);
  const record = (await engine.getRun(run.trials[0]!.runId!))!;
  models.push(...Object.values(record.models!).map((m) => m.model));
  expect(models).toEqual(["version-model"]);
  expect(record.workflowVersion).toBe(run.measured!.version);

  const kept = join(ws.dir, run.trials[0]!.repository!);
  expect(readFileSync(join(kept, ".claude/skills/style/extra.txt"), "utf8")).toBe("EXTRA\n");
  expect(existsSync(join(kept, ".agents/skills/style"))).toBe(false);
  expect(readFileSync(join(kept, ".mcp.json"), "utf8")).toContain('"case"');
  // The Setup's files are laid over the Case commit's history, and are no part of what the Trial changed.
  expect(git(kept, "rev-list", "--all", "--count")).toBe(git(ws.dir, "rev-list", "--count", opened.base));
  expect(run.trials[0]!.diff).toContain("answer.txt");
  expect(run.trials[0]!.diff).not.toContain(".telemachus");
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

it("runs a Trial unattended: questions are answered by the Simulated Operator and Guards are approved by the Measurement", async () => {
  let step = 0;
  const opened = await workspace({
    workflows: { guarded: GUARDED },
    benchmark: `${BENCHMARK}simulatedOperator: Stand-in\n`,
    files: {
      ".telemachus/model-profiles.yaml": "profiles:\n  - { name: Stand-in, provider: anthropic, model: m-operator }\n",
    },
    // One model per Step, in order.
    options: {
      chatModelFactory: (spec) =>
        new ScriptedChatModel(
          spec.model === "m-operator"
            ? [new AIMessage("42")]
            : step++ % 2 === 0
              ? [toolCall("ask_operator", { question: "Which number?" }), new AIMessage("42")]
              : [toolCall("write_file", { path: "answer.txt", content: "42" }), new AIMessage("done")],
        ),
    },
  });

  const run = await benchmarked(opened, {
    setup: await opened.side("guarded"),
    keepTrialRepositories: true,
  });

  expect(run.trials.map((t) => t.grade)).toEqual([1]);
  const record = (await opened.engine.getRun(run.trials[0]!.runId!))!;
  expect(record.status).toBe("succeeded");
  expect(record.approvals).toMatchObject([{ step: "ask", decision: "approved", by: "benchmark-run" }]);
  expect(record.questions).toMatchObject([{ question: "Which number?", answer: "42", outcome: "answered" }]);
  expect(record.events.map((e) => e.type)).not.toContain("run-paused");
  await expect(opened.engine.setRunAnswering(record.id, true)).rejects.toMatchObject({ code: "run-is-trial" });
});

it("leaves Trials out of the Run list, pending approvals and Performance", async () => {
  const opened = await workspace();
  const published: number[] = [];
  opened.engine.onRunsChange((runs) => published.push(runs.length));

  const run = await benchmarked(opened, { keepTrialRepositories: true });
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
    setup: await opened.side("tooled"),
    keepTrialRepositories: true,
  });

  expect(run.trials.map((t) => [t.error, t.grade])).toEqual([[undefined, 1]]);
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
    setup: await opened.side("numbered"),
    keepTrialRepositories: true,
  });

  expect(run.trials.map((t) => t.status)).toEqual(["graded"]);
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
  await onBranch(ws, files);
  const engine = await openEngine({
    workspaceDir: dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel(writesAnswer()),
    random: () => 0.999999,
  });
  open = { ws, engine } as NonNullable<typeof open>;
  const version = { workflowId: "writer", version: (await engine.workflowVersions("writer"))[0]!.commit };

  const run = await (
    await measureOne(engine, {
      setup: version,
      k: 1,
      concurrency: 1,
      keepTrialRepositories: true,
    })
  ).done;

  expect(run.trials.map((t) => [t.error, t.grade])).toEqual([[undefined, 1]]);
  const kept = join(dir, run.trials[0]!.repository!);
  expect(existsSync(join(kept, "README.md"))).toBe(true);
  expect(existsSync(join(kept, "outside.txt"))).toBe(false);
});

it("fails a Measurement that a stopped Telemachus left going, and removes its Trial repositories", async () => {
  const opened = await workspace();
  const dir = join(opened.ws.dir, ".telemachus/measurements");
  const repository = join(opened.ws.dir, ".telemachus/worktrees/run-lost");
  const folder = join(opened.ws.dir, ".telemachus/trials/lost");
  mkdirSync(dir, { recursive: true });
  mkdirSync(repository, { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(dir, "stale.json"),
    JSON.stringify({
      id: "stale",
      status: "running",
      pid: process.pid,
      startedAt: "2026-01-01T00:00:00.000Z",
      keepTrialRepositories: false,
      trials: [{ case: "forty-two", status: "running", repository: ".telemachus/worktrees/run-lost" }],
    }),
  );

  const reopened = await openEngine({ workspaceDir: opened.ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });

  expect(await reopened.getMeasurement("stale")).toMatchObject({
    status: "failed",
    trials: [{ status: "ungraded", error: expect.stringContaining("stopped") }],
  });
  expect(existsSync(repository)).toBe(false);
  expect(existsSync(folder)).toBe(false);
  await reopened.close();
});

it("reads a Measurement saved while its one Setup was still named as a side", async () => {
  const opened = await workspace();
  const dir = join(opened.ws.dir, ".telemachus/measurements");
  mkdirSync(dir, { recursive: true });
  const model = { profile: "Fast", provider: "anthropic", model: "m" };
  const saved = (id: string, models: unknown) =>
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({
        id,
        status: "finished",
        startedAt: "2026-01-01T00:00:00.000Z",
        measured: { workflowId: "writer" },
        models,
        trials: [{ case: "forty-two", side: "setup", number: 1, status: "graded", grade: 1 }],
      }),
    );
  saved("sided", { setup: { write: model } });
  // Saved since, by a Workflow whose Step happens to be named "setup".
  saved("since", { setup: model });

  expect(await opened.engine.getMeasurement("sided")).toMatchObject({ models: { write: model } });
  expect((await opened.engine.getMeasurement("sided"))!.trials).toEqual([
    { case: "forty-two", number: 1, status: "graded", grade: 1 },
  ]);
  expect((await opened.engine.getMeasurement("since"))!.models).toEqual({ setup: model });
});

it("settles when the engine is closed in the middle of a Measurement, and starts no more Trials", async () => {
  const opened = await workspace();
  const side = await opened.side();
  const request = { setup: side, k: 2, concurrency: 1 };
  const started = await measureOne(opened.engine, request);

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

  expect(run.trials.map((t) => t.diffError)).toEqual([undefined]);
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
  expect(run.trials.map((t) => [t.grade, t.diffError])).toEqual([[1, undefined]]);
  expect(readdirSync(join(opened.ws.dir, ".telemachus/trials")).filter((n) => !n.startsWith("."))).toEqual([]);
});
