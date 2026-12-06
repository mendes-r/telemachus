import { join } from "node:path";
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEngine, type Engine, type EngineOptions } from "../../src/engine/index.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const model = "{ provider: claude-code, name: sonnet }";
const step = (extra = "") => `
name: Hosted
steps:
  - id: a
    instruction: Do the work.
    model: ${model}
${extra}`;

const NO_OPERATOR =
  "No Operator is available during this Step. Don't ask questions: decide, and state your assumptions in your Output.";

const skill = (name: string) => `---\nname: ${name}\ndescription: About ${name}\n---\n\n${name} body.\n`;

async function open(yaml: string, script: FakeTurn[], options: Partial<EngineOptions> = {}) {
  ws = createFixtureWorkspace({
    "AGENTS.md": "Be kind.",
    ".claude/skills/house/SKILL.md": skill("house"),
    ".claude/skills/extra/SKILL.md": skill("extra"),
    ".claude/skills/secret/SKILL.md": skill("secret"),
    "docs/a.txt": "inside",
    "private/b.txt": "hidden",
    ".telemachus/workflows/w.yaml": yaml,
  });
  const host = new FakeHost(script);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("no chat model for a subscription Provider");
    },
    hosts: { "claude-code": host },
    ...options,
  });
  return { engine, host };
}

async function run(yaml: string, script: FakeTurn[], options: Partial<EngineOptions> = {}) {
  const opened = await open(yaml, script, options);
  const record = await (await opened.engine.startRun("w", {})).done;
  return { ...opened, record };
}

describe("a Step on a subscription Provider", () => {
  it("starts a session with the Step's prompt in the Run's worktree and takes the last reply as its Output", async () => {
    const { host, record } = await run(step("    skills: { required: [house], available: [extra] }\n"), [
      { text: "Thinking. ", calls: [{ name: "load_skill", args: { name: "extra" } }] },
      { text: "All done." },
    ]);

    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(record.outputs.a).toBe("All done.");
    const { request, sent, closed } = host.sessions[0];
    expect(request.model).toBe("sonnet");
    expect(request.systemPrompt).toContain("# Workspace Context\n## AGENTS.md\nBe kind.");
    expect(request.systemPrompt).toContain("# Required Skills\n## Skill: house");
    expect(request.systemPrompt).toContain("- extra: About extra");
    expect(request.systemPrompt).toContain("# Your instruction\nDo the work.");
    expect(request.systemPrompt.endsWith(NO_OPERATOR)).toBe(true);
    expect(request.systemPrompt).not.toContain("secret");
    expect(request.cwd).toBe(join(ws.dir, record.worktree!));
    expect(sent).toEqual([[]]);
    expect(closed).toBe(true);
  });
});

const callsOf = (record: { events: { type: string }[] }) => record.events.filter((e) => e.type === "tool-call");
const writeTurn = (n: number): FakeTurn => ({
  calls: [{ name: "write_file", args: { path: `f${n}.txt`, content: "x" } }],
});
const writes = (n: number) => Array.from({ length: n }, (_, i) => writeTurn(i));

const json = `name: Hosted
steps:
  - id: a
    instruction: Decide.
    model: ${model}
    output: { type: json, schema: { type: object, properties: { next: { type: string }, n: { type: number } }, required: [n] } }
  - { id: "yes", instruction: Yes., model: ${model} }
  - { id: "no", instruction: No., model: ${model} }
transitions:
  - { from: a, to: "yes", guard: { type: output-schema } }
  - { from: a, to: "no", guard: { type: output-schema } }
`;

describe("what stays in Telemachus on a subscription Provider", () => {
  it("offers only the declared tools and refuses an undeclared call", async () => {
    const { host, record } = await run(step("    files: { write: false }\n"), [
      { calls: [{ name: "write_file", args: { path: "x.txt", content: "x" } }] },
      { text: "ok" },
    ]);
    expect(host.sessions[0].request.tools.map((t) => t.name)).toEqual(["read_file", "search"]);
    expect(host.sessions[0].results[0]).toMatchObject({
      isError: true,
      text: 'Tool "write_file" is not available to this Step. Available tools: read_file, search.',
    });
    expect(callsOf(record)).toMatchObject([{ tool: "write_file", refused: true }]);
  });

  it("describes each tool with a JSON Schema", async () => {
    const { host } = await run(step("    skills: { available: [extra] }\n"), [{ text: "ok" }]);
    expect(host.sessions[0].request.tools).toMatchObject([
      { name: "load_skill", inputSchema: { type: "object", properties: { name: { type: "string" } } } },
    ]);
  });

  it("loads only Available Skills, on demand", async () => {
    const { host, record } = await run(step("    skills: { available: [extra] }\n"), [
      { calls: ["extra", "secret"].map((name) => ({ name: "load_skill", args: { name } })) },
      { text: "ok" },
    ]);
    expect(host.sessions[0].results[0].text).toContain("extra body.");
    expect(host.sessions[0].results[1].text).toBe('Skill "secret" is not available in this Step.');
    expect(record.events).toContainEqual({ type: "skill-loaded", step: "a", skill: "extra", how: "on-demand" });
    expect(record.events).toContainEqual({ type: "skill-refused", step: "a", skill: "secret" });
  });

  it("confines file paths", async () => {
    const { host } = await run(step('    files: { paths: ["docs/**"] }\n'), [
      { calls: ["docs/a.txt", "private/b.txt", "../x"].map((path) => ({ name: "read_file", args: { path } })) },
      { text: "ok" },
    ]);
    const [inside, hidden, outside] = host.sessions[0].results.map((r) => r.text);
    expect(inside).toContain("inside");
    expect(hidden).toMatch(/^Refused:/);
    expect(outside).toMatch(/^Refused:/);
  });

  it("takes a JSON Output from extract, retries a bad one with feedback and branches on next", async () => {
    const { host, record } = await run(json, [
      { text: "I think no." },
      { calls: [{ name: "extract", args: { n: "one", next: "no" } }] },
      { calls: [{ name: "extract", args: { n: 1, next: "no" } }] },
      { text: "No." },
    ]);
    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(JSON.parse(record.outputs.a)).toEqual({ n: 1, next: "no" });
    expect(record.outputs.no).toBe("No.");
    expect(record.outputs.yes).toBeUndefined();
    const [first, retry, branch] = host.sessions;
    expect(first.request.tools).toMatchObject([{ name: "extract", endsStep: true }]);
    expect(first.sent).toEqual([[], ["Submit your final Output by calling the extract tool."]]);
    expect(retry.sent[0].join()).toContain("failed validation");
    expect(branch.sent[0].join()).toContain('Output of Step "a"');
  });

  it("runs no more tools once extract has ended the Step", async () => {
    const { host, engine } = await open(
      step("    files: { write: true }\n    output: { type: json, schema: { type: object } }\n"),
      [],
    );
    const results: unknown[] = [];
    host.startSession = async (request) => ({
      send: async () => {
        request.turnStarted();
        await request.callTool("extract", {});
        results.push(await request.callTool("write_file", { path: "late.txt", content: "x" }));
        results.push(request.turnStarted());
        return "";
      },
      close: async () => {},
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("succeeded");
    expect(results).toMatchObject([{ isError: true, endsStep: true }, false]);
    expect(callsOf(record)).toEqual([]);
  });

  it("stops the host at the Turn limit and fails the Run", async () => {
    const { host, record } = await run(step("    files: { write: true }\n    maxTurns: 3\n"), writes(10));
    expect(record.status).toBe("failed");
    expect(record.error).toBe('Step "a" used all 3 Turns without producing its Output');
    expect(host.turns).toBe(3);
    expect(host.sessions[0].request.turnLimit).toBe(3);
    expect(host.sessions[0].request.signal.aborted).toBe(true);
    expect(host.sessions[0].closed).toBe(true);
  });

  it("fails the same way when the host throws on being stopped", async () => {
    const { host, engine } = await open(step("    maxTurns: 1\n"), []);
    host.startSession = async (request) => ({
      send: async () => {
        while (request.turnStarted());
        throw new Error("aborted");
      },
      close: async () => {},
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.error).toBe('Step "a" used all 1 Turns without producing its Output');
  });

  it("lets an unlimited Step run, and measures its Turns and tokens but no money", async () => {
    const usage = { inputTokens: 10, outputTokens: 2 };
    const { host, record } = await run(
      step("    files: { write: true }\n    maxTurns: unlimited\n"),
      [...writes(30).map((t) => ({ ...t, usage })), { text: "ok", usage }],
      { pricing: { sonnet: { inputPerMTok: 1_000_000, outputPerMTok: 1_000_000 } } },
    );
    expect(record.status).toBe("succeeded");
    expect(host.sessions[0].request.turnLimit).toBeUndefined();
    expect(record.measurements.steps.a).toMatchObject({ turns: 31, inputTokens: 310, outputTokens: 62, costUsd: 0 });
    expect(record.events.filter((e) => e.type === "turn")).toHaveLength(31);
  });

  it("makes a chat span for each Turn with that Turn's tokens", async () => {
    const exporter = new InMemorySpanExporter();
    const tracerProvider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    await run(
      step("    files: {}\n"),
      [
        { calls: [{ name: "search", args: { query: "x" } }], usage: { inputTokens: 5, outputTokens: 1 } },
        { text: "ok", usage: { inputTokens: 7, outputTokens: 2 } },
      ],
      { tracerProvider },
    );
    const chats = exporter.getFinishedSpans().filter((s) => s.name === "chat sonnet");
    expect(chats.map((s) => s.attributes["gen_ai.usage.input_tokens"])).toEqual([5, 7]);
    expect(chats[0].attributes["gen_ai.provider.name"]).toBe("claude-code");
  });

  it("stops the host when the Run is cancelled, and closes the adapter with the engine", async () => {
    const forever = Array.from({ length: 5000 }, (_, i) => writeTurn(i % 5));
    const { host, engine } = await open(step("    files: { write: true }\n    maxTurns: unlimited\n"), forever);
    const handle = await engine.startRun("w", {});
    await vi.waitFor(() => expect(host.turns).toBeGreaterThan(2), { timeout: 5000 });
    await engine.cancelRun(handle.id);
    expect((await handle.done).status).toBe("cancelled");
    expect(host.sessions[0].request.signal.aborted).toBe(true);
    const after = host.turns;
    await new Promise((r) => setTimeout(r, 200));
    expect(host.turns).toBeLessThanOrEqual(after + 1);
    await engine.close();
    expect(host.closed).toBe(true);
  });
});

describe("an Eval judged on a subscription Provider", () => {
  it("records its score", async () => {
    const yaml = step(`    evals:\n      - { id: tidy, type: judge, rubric: Is it tidy?, model: ${model} }\n`);
    const { host, record } = await run(yaml, [
      { text: "Done." },
      { text: '{"score": 0.5, "reason": "Half."}', usage: { inputTokens: 9, outputTokens: 3, estimatedCostUsd: 0.25 } },
    ]);
    expect(record.scores.a).toMatchObject([{ id: "tidy", score: 0.5, reason: "Half." }]);
    expect(record.scores.a[0]).toMatchObject({
      usage: { inputTokens: 9, outputTokens: 3, estimatedCostUsd: 0.25 },
      cost: { costUsd: 0, estimatedCostUsd: 0.25, credits: 0 },
    });
    const judge = host.sessions[1];
    expect(judge.request.tools).toEqual([]);
    expect(judge.sent[0][0]).toContain("Is it tidy?");
    expect(judge.closed).toBe(true);
  });
});

describe("a subscription Provider with no adapter", () => {
  it("is a problem on the Workflow, which can't be run but can be saved", async () => {
    const yaml = step("    evals:\n      - { id: e, type: judge, rubric: r, model: { provider: copilot, name: g } }\n");
    const { engine } = await open(yaml, [], { hosts: {} });
    const [entry] = await engine.workflows();
    expect(entry.valid).toBe(false);
    const problem = (provider: string, who: string) => ({
      rule: "provider-unusable",
      step: "a",
      message: `${who} uses Provider "${provider}": Provider "${provider}" is not available yet`,
    });
    expect(entry.issues).toEqual([problem("claude-code", 'Step "a"'), problem("copilot", 'Eval "e" of Step "a"')]);
    await expect(engine.startRun("w", {})).rejects.toMatchObject({ code: "invalid-workflow" });
    expect((await engine.saveWorkflow("w", entry.workflow)).workflow?.steps[0].model.provider).toBe("claude-code");
  });
});
