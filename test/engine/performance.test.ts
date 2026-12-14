import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const FILE = ".telemachus/workflows/summarise.yaml";
const workflow = (instruction: string) => `
name: Summarise
steps:
  - id: write
    instruction: ${instruction}
    model: { name: writer }
  - id: polish
    instruction: Polish it.
    model: { name: writer }
transitions:
  - { from: write, to: polish }
`;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: ws.dir, encoding: "utf8" }).trim();
const usage = (i: number, o: number) => ({ input_tokens: i, output_tokens: o, total_tokens: i + o });
const reply = (text: string, i: number, o: number) => new AIMessage({ content: text, usage_metadata: usage(i, o) });

/** An engine whose writer plays the given script, in order, across all Runs. */
function engineWith(writer: AIMessage[], env: Record<string, string> = {}) {
  const w = new ScriptedChatModel(writer);
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k", ...env },
    chatModelFactory: () => w,
    pricing: { writer: { inputPerMTok: 1000, outputPerMTok: 2000 } },
  });
}

it("shows cost, tokens, latency, and attempts per Run and per Step", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Write.") });
  const engine = await engineWith([reply("A", 1000, 500), reply("B", 200, 100)]);
  const run = await (await engine.startRun("summarise", {})).done;

  const { runs } = await engine.performance();
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ runId: run.id, workflowId: "summarise", status: "succeeded", draft: false });
  expect(runs[0].total).toMatchObject({ inputTokens: 1200, outputTokens: 600, attempts: 2, turns: 2 });
  expect(runs[0].total.costUsd).toBeCloseTo(2.4, 6);
  expect(runs[0].steps.write).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1 });
  expect(runs[0].steps.write.costUsd).toBeCloseTo(2, 6);
});

const edit = (instruction: string, commit: boolean) => {
  writeFileSync(join(ws.dir, FILE), workflow(instruction));
  if (!commit) return;
  git("add", "-A");
  git("commit", "-m", instruction);
};

it("compares Workflow Versions of a Workflow with mean figures, leaving Draft Runs out", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Write v1.") });
  const v1 = git("rev-parse", "HEAD");
  const engine = await engineWith([
    reply("a", 100, 100),
    reply("b", 100, 100), // v1 run 1: 200 in, 200 out
    reply("a", 300, 100),
    reply("b", 300, 100), // v1 run 2: 600 in, 200 out
    reply("a", 50, 10),
    reply("b", 50, 10), // v2
    reply("a", 9999, 9999),
    reply("b", 9999, 9999), // draft
  ]);
  await (
    await engine.startRun("summarise", {})
  ).done;
  await (
    await engine.startRun("summarise", {})
  ).done;
  edit("Write v2.", true);
  const v2 = git("rev-parse", "HEAD");
  await (
    await engine.startRun("summarise", {})
  ).done;
  edit("Write draft.", false);
  const draft = await (await engine.startRun("summarise", {})).done;
  expect(draft.draft).toBe(true);

  const perf = await engine.performance();
  expect(perf.runs.find((r) => r.runId === draft.id)?.draft).toBe(true);
  const [wf] = perf.workflows;
  expect(wf).toMatchObject({ workflowId: "summarise", workflowName: "Summarise" });
  expect(wf.versions.map((v) => v.version)).toEqual([v2, v1]); // newest first
  const [b, a] = wf.versions;
  expect(a.runCount).toBe(2);
  expect(a.mean).toMatchObject({ inputTokens: 400, outputTokens: 200, attempts: 2, turns: 2 });
  expect(a.steps.write).toMatchObject({ inputTokens: 200, outputTokens: 100 });
  expect(b.runCount).toBe(1);
  expect(b.mean).toMatchObject({ inputTokens: 100, outputTokens: 20 });
});

const profiles = (model: string) => `profiles:\n  - { name: fast, provider: anthropic, model: ${model} }\n`;
const WITH_PROFILE = "name: Summarise\nsteps:\n  - { id: write, instruction: Write., model: fast }\n";
const commit = (message: string, file: string, content: string) => {
  mkdirSync(dirname(join(ws.dir, file)), { recursive: true });
  writeFileSync(join(ws.dir, file), content);
  git("add", "-A");
  git("commit", "-m", message);
  return git("rev-parse", "HEAD");
};

it("keeps Runs before and after a committed skill change apart", async () => {
  const SKILL = ".claude/skills/house/SKILL.md";
  const skill = (body: string) => `---\nname: house\ndescription: House style\n---\n${body}\n`;
  ws = createFixtureWorkspace({
    [FILE]:
      "name: Summarise\nsteps:\n  - { id: write, instruction: W., model: { name: writer }, skills: { required: [house] } }\n",
    [SKILL]: skill("Be brief."),
  });
  const before = git("rev-parse", "HEAD");
  const engine = await engineWith([reply("a", 100, 10), reply("a", 300, 10), reply("a", 7000, 10)]);
  const run = async () => (await engine.startRun("summarise", {})).done;
  await run();
  await run();
  const after = commit("be thorough", SKILL, skill("Be thorough."));
  await run();

  const [wf] = (await engine.performance()).workflows;
  expect(wf.versions.map((v) => [v.version, v.runCount, v.mean.inputTokens])).toEqual([
    [after, 1, 7000],
    [before, 2, 200],
  ]);
});

it("keeps Runs before and after a committed Model Profile repoint apart", async () => {
  ws = createFixtureWorkspace({ [FILE]: WITH_PROFILE, ".telemachus/model-profiles.yaml": profiles("writer") });
  const before = git("rev-parse", "HEAD");
  const engine = await engineWith([reply("a", 100, 10), reply("a", 7000, 10)]);
  const run = async () => (await engine.startRun("summarise", {})).done;
  await run();
  const after = commit("bigger", ".telemachus/model-profiles.yaml", profiles("bigger"));
  await run();

  const [wf] = (await engine.performance()).workflows;
  expect(wf.versions.map((v) => [v.version, v.models?.write.model, v.runCount])).toEqual([
    [after, "bigger", 1],
    [before, "writer", 1],
  ]);
  expect((await engine.performance()).runs[0].models).toEqual({
    write: { profile: "fast", provider: "anthropic", model: "bigger" },
  });
});

// Before ADR 0016 only the Workflow file's commits made a new Version, so a repoint left it as it was.
it("leaves a Run recorded under the file's commit alone, keeping its models apart", async () => {
  ws = createFixtureWorkspace({ [FILE]: WITH_PROFILE, ".telemachus/model-profiles.yaml": profiles("writer") });
  const fileCommit = git("rev-parse", "HEAD");
  const engine = await engineWith([reply("a", 100, 10), reply("a", 7000, 10)]);
  const run = async () => (await engine.startRun("summarise", {})).done;
  await run();
  commit("bigger", ".telemachus/model-profiles.yaml", profiles("bigger"));
  const second = await run();
  const stored = join(ws.dir, `.telemachus/runs/${second.id}.json`);
  writeFileSync(stored, JSON.stringify({ ...JSON.parse(readFileSync(stored, "utf8")), workflowVersion: fileCommit }));

  expect((await engine.getRun(second.id))?.workflowVersion).toBe(fileCommit);
  const [wf] = (await engine.performance()).workflows;
  expect(wf.versions.map((v) => [v.version, v.models?.write.model, v.runCount])).toEqual([
    [fileCommit, "bigger", 1],
    [fileCommit, "writer", 1],
  ]);
});

it("shows how often each approval Guard was rejected", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/pub.yaml": `
name: Publish
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  });
  const model = new ScriptedChatModel(["d1", "d2", "pub", "d3", "pub"].map((t) => new AIMessage(t)));
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  // Run 1: rejected once, then approved. Run 2: approved straight away.
  const first = await (await engine.startRun("pub", {})).done;
  await (
    await engine.rejectRun(first.id, "Too vague")
  ).done;
  await (
    await engine.approveRun(first.id)
  ).done;
  const second = await (await engine.startRun("pub", {})).done;
  await (
    await engine.approveRun(second.id)
  ).done;

  const { guards } = await engine.performance();
  expect(guards).toEqual([
    { workflowId: "pub", workflowName: "Publish", step: "draft", approved: 2, rejected: 1, rejectionRate: 1 / 3 },
  ]);
});

const BASE = "https://langfuse.example/";

it("links each Run and Step to its Langfuse trace when LANGFUSE_BASE_URL is configured", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Write.") });
  const exporter = new InMemorySpanExporter();
  const tracerProvider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  const model = new ScriptedChatModel([reply("A", 1, 1), reply("B", 1, 1)]);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k", LANGFUSE_BASE_URL: BASE },
    chatModelFactory: () => model,
    tracerProvider,
  });
  await (
    await engine.startRun("summarise", {})
  ).done;

  const spans = exporter.getFinishedSpans();
  const traceId = spans.find((s) => s.name.startsWith("invoke_workflow"))!.spanContext().traceId;
  const stepSpan = (id: string) => spans.find((s) => s.name === `invoke_agent ${id}`)!.spanContext().spanId;
  const [run] = (await engine.performance()).runs;
  expect(run.traceUrl).toBe(`https://langfuse.example/trace/${traceId}`);
  expect(run.steps.write.traceUrl).toBe(`https://langfuse.example/trace/${traceId}?observation=${stepSpan("write")}`);
  expect(run.steps.polish.traceUrl).toBe(`https://langfuse.example/trace/${traceId}?observation=${stepSpan("polish")}`);
});

it("has no trace links without Langfuse, and still works with no tracing at all", async () => {
  ws = createFixtureWorkspace({ [FILE]: workflow("Write.") });
  const engine = await engineWith([reply("A", 1, 1), reply("B", 1, 1)]);
  await (
    await engine.startRun("summarise", {})
  ).done;
  const [run] = (await engine.performance()).runs;
  expect(run.traceUrl).toBeUndefined();
  expect(run.steps.write.traceUrl).toBeUndefined();
  expect(run.total.attempts).toBe(2);
});
