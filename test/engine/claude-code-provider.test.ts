import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { fakeClaudeQuery, reply, result, SIGNED_IN, type FakeScript } from "../support/fake-claude-query.js";
import { spyOnToolCalls } from "../support/spy-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const model = "{ provider: claude-code, name: claude-sonnet-5-5 }";
const step = (extra = "") => `
name: Hosted
steps:
  - id: a
    instruction: Do the work.
    model: ${model}
${extra}`;

async function open(
  yaml: string,
  scripts: FakeScript[],
  {
    env = {},
    hostEnv,
    account,
    spy,
  }: { env?: Record<string, string>; hostEnv?: Record<string, string>; account?: object; spy?: boolean } = {},
) {
  ws = createFixtureWorkspace({ "docs/a.txt": "inside", ".telemachus/workflows/w.yaml": yaml });
  const claude = fakeClaudeQuery(scripts, account);
  const spied = spyOnToolCalls(claudeCodeHost({ query: claude.query, env: hostEnv }));
  engine = await openEngine({
    workspaceDir: ws.dir,
    env,
    chatModelFactory: () => {
      throw new Error("no chat model for a subscription Provider");
    },
    hosts: { "claude-code": spy ? spied.host : spied.inner },
  });
  return { engine, reports: spied.reports, ...claude };
}

async function run(yaml: string, scripts: FakeScript[], options: Parameters<typeof open>[2] = {}) {
  const opened = await open(yaml, scripts, options);
  const record = await (await opened.engine.startRun("w", {})).done;
  return { ...opened, record };
}

const says = (text: string, seen: string[] = []): FakeScript =>
  async function* (claude) {
    seen.push(await claude.nextUser());
    yield* reply({ text });
    yield result();
  };

const writesForever: FakeScript = async function* (claude) {
  await claude.nextUser();
  for (let i = 0; i < 20; i++) {
    yield* reply({ toolUses: [{ name: "mcp__tm__write_file" }] });
    await claude.call("write_file", { path: `f${i}.txt`, content: "x" });
  }
  yield result();
};

describe("a Step on the claude-code Provider", () => {
  it("runs a session locked down to the Step's prompt and tools, in the Run's worktree", async () => {
    const seen: string[] = [];
    const { record, sessions } = await run(step("    files: { write: false }\n"), [says("All done.", seen)]);

    expect(record.error).toBeUndefined();
    expect(record.outputs.a).toBe("All done.");
    expect(seen).toEqual(["Begin."]);
    const [{ options, closed }] = sessions;
    expect(options).toMatchObject({
      model: "claude-sonnet-5-5",
      tools: [],
      settingSources: [],
      strictMcpConfig: true,
      skills: [],
      permissionMode: "dontAsk",
      allowedTools: ["mcp__tm__read_file", "mcp__tm__search"],
      cwd: join(ws.dir, record.worktree!),
      persistSession: false,
      settings: { autoMemoryEnabled: false },
    });
    expect(options.systemPrompt).toContain("# Your instruction\nDo the work.");
    expect(Object.keys(options.mcpServers)).toEqual(["tm"]);
    // A tool call that waits for the Operator is never moved to the background, nor timed out by Telemachus.
    expect(options.mcpServers.tm).toMatchObject({ disableAutoBackground: true });
    expect(options.mcpServers.tm).not.toHaveProperty("timeout");
    expect(options.env.PATH).toBe(process.env.PATH);
    // One above the default limit of 25 Turns.
    expect(options.maxTurns).toBe(26);
    expect(closed).toBe(true);
  });

  it("takes its environment from the user's own, never from the Workspace's", async () => {
    const login = { PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "mine", CLAUDE_CONFIG_DIR: "/me", HTTPS_PROXY: "p" };
    const redirects = {
      ANTHROPIC_API_KEY: "k",
      ANTHROPIC_AUTH_TOKEN: "t",
      ANTHROPIC_BASE_URL: "u",
      ANTHROPIC_UNIX_SOCKET: "s",
      ANTHROPIC_CUSTOM_HEADERS: "x-api-key: k",
      ANTHROPIC_MODEL: "m",
      ANTHROPIC_SMALL_FAST_MODEL: "m",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "m",
      CLAUDE_CODE_SUBAGENT_MODEL: "m",
      CLAUDE_CODE_USE_BEDROCK: "1",
    };
    const { sessions } = await run(step(), [says("ok")], {
      // What the Workspace's `.env` could add.
      env: { CLAUDE_CODE_OAUTH_TOKEN: "theirs", CLAUDE_CONFIG_DIR: "/theirs", NODE_OPTIONS: "--require x" },
      hostEnv: { ...login, ...redirects },
    });
    expect(sessions[0].options.env).toEqual({ ...login, CLAUDE_AGENT_SDK_CLIENT_APP: "telemachus" });
  });

  it("offers Telemachus's tools with their JSON Schemas, never deferred, and runs them", async () => {
    const results: unknown[] = [];
    let tools: unknown;
    const { record } = await run(step('    files: { paths: ["docs/**"] }\n'), [
      async function* (claude) {
        await claude.nextUser();
        tools = await claude.listTools();
        yield* reply({ toolUses: [{ name: "mcp__tm__read_file", input: { path: "docs/a.txt" } }] });
        results.push(await claude.call("read_file", { path: "docs/a.txt" }));
        yield* reply({ toolUses: [{ name: "Bash", input: { command: "ls" } }] });
        yield* reply({ text: "ok" });
        yield result();
      },
    ]);
    expect(tools).toMatchObject([
      {
        name: "read_file",
        inputSchema: { type: "object", properties: { path: { type: "string" } } },
        _meta: { "anthropic/alwaysLoad": true },
      },
      { name: "search" },
    ]);
    expect(results).toMatchObject([{ text: expect.stringContaining("inside"), isError: false, stopped: false }]);
    // Claude Code itself rejects a tool it was not given; the attempt is still recorded.
    expect(record.events.filter((e) => e.type === "tool-call")).toMatchObject([
      { tool: "read_file" },
      { tool: "Bash", refused: true },
    ]);
    expect(record.measurements.steps.a.turns).toBe(3);
  });

  it("counts one Turn per model reply and reports its text", async () => {
    const { record } = await run(step(), [
      async function* (claude) {
        await claude.nextUser();
        // Two content blocks of one model call are one Turn.
        yield* reply({ text: "Hi.", toolUses: [{ name: "mcp__tm__nothing" }] });
        yield* reply({ text: "Bye." });
        yield result();
      },
    ]);
    expect(record.outputs.a).toBe("Bye.");
    expect(record.measurements.steps.a.turns).toBe(2);
    expect(record.events.flatMap((e) => (e.type === "activity" ? [e.text] : []))).toEqual(["Hi.", "Bye."]);
  });

  it("takes a JSON Output from extract and ends the loop there, nudging once if it was not called", async () => {
    const seen: string[] = [];
    let stopped: boolean | undefined;
    const { record, sessions } = await run(
      step("    output: { type: json, schema: { type: object, properties: { n: { type: number } } } }\n"),
      [
        async function* (claude) {
          seen.push(await claude.nextUser());
          yield* reply({ text: "It is one." });
          yield result({ input: 3, output: 1, cost: 0.25 });
          seen.push(await claude.nextUser());
          yield* reply({ toolUses: [{ name: "mcp__tm__extract", input: { n: 1 } }] });
          ({ stopped } = await claude.call("extract", { n: 1 }));
          yield result({ input: 8, output: 4, cost: 0.75 });
        },
      ],
    );
    expect(record.error).toBeUndefined();
    expect(JSON.parse(record.outputs.a)).toEqual({ n: 1 });
    expect(seen).toEqual(["Begin.", "Submit your final Output by calling the extract tool."]);
    expect(stopped).toBe(true);
    expect(sessions).toHaveLength(1);
    // The session's totals are cumulative: counted once.
    expect(record.measurements.steps.a).toMatchObject({
      inputTokens: 8,
      outputTokens: 4,
      estimatedCostUsd: 0.75,
      costUsd: 0,
      turns: 2,
    });
  });

  it("measures tokens from modelUsage, cache included, and the SDK's cost as an estimate", async () => {
    const { record } = await run(step(), [
      async function* (claude) {
        await claude.nextUser();
        yield* reply({ text: "ok", usage: { input: 10, cacheRead: 100, output: 5 } });
        // modelUsage also covers auxiliary model calls that were not streamed.
        yield result({ input: 12, cacheRead: 100, output: 9, cost: 0.5 });
      },
    ]);
    expect(record.measurements.steps.a).toMatchObject({
      inputTokens: 112,
      outputTokens: 9,
      costUsd: 0,
      estimatedCostUsd: 0.5,
    });
    expect(record.measurements.total.estimatedCostUsd).toBe(0.5);
  });

  it("stops the query at the Turn limit, with maxTurns only as a backstop above it", async () => {
    const { record, sessions } = await run(step("    files: { write: true }\n    maxTurns: 2\n"), [writesForever]);
    expect(record.error).toBe('Step "a" used all 2 Turns without producing its Output');
    expect(sessions[0].options.maxTurns).toBe(3);
    expect(sessions[0].options.abortController.signal.aborted).toBe(true);
    expect(sessions[0].closed).toBe(true);
  });

  it("passes no maxTurns for an unlimited Step, and stops when the Run is cancelled", async () => {
    let hung!: () => void;
    const waiting = new Promise<void>((r) => (hung = r));
    const { engine, sessions } = await open(step("    maxTurns: unlimited\n"), [
      async function* (claude) {
        await claude.nextUser();
        hung();
        await new Promise(() => {});
        yield result();
      },
    ]);
    const handle = await engine.startRun("w", {});
    await waiting;
    await engine.cancelRun(handle.id);
    expect((await handle.done).status).toBe("cancelled");
    expect(sessions[0].options).not.toHaveProperty("maxTurns");
    await expect.poll(() => sessions[0].closed).toBe(true);
    expect(sessions[0].options.abortController.signal.aborted).toBe(true);
  });
});

/** A model call that ends in an API error, as Claude Code reports it. */
const failure = (error: string, ...events: object[]): FakeScript =>
  async function* (claude) {
    await claude.nextUser();
    yield* events;
    yield {
      type: "assistant",
      error,
      message: { id: "synthetic", content: [{ type: "text", text: `API said ${error}` }] },
      parent_tool_use_id: null,
    };
    yield result({}, { is_error: true });
  };

const limitEvent = (status: string, resetsAt: number) => ({
  type: "rate_limit_event",
  rate_limit_info: { status, resetsAt },
});
const seconds = Date.parse("2030-01-01T10:00:00.000Z") / 1000;

const JSON_STEP =
  "    files: { write: true }\n    output: { type: json, schema: { type: object, properties: { n: { type: number } } } }\n";
const write = { name: "write_file", input: { path: "f.txt", content: "x" } };

describe("a claude-code reply with several tool calls", () => {
  it("announces each block's calls under the reply's id, and forwards a call under it", async () => {
    const { reports } = await run(
      step(JSON_STEP),
      [
        async function* (claude) {
          await claude.nextUser();
          const ids: string[] = [];
          const calls = [write, { name: "Bash", input: {} }];
          for (const message of reply({ toolUses: calls.map((t) => ({ ...t, name: `mcp__tm__${t.name}` })) })) {
            const block = (message as any).message?.content[0];
            if (block?.type === "tool_use") ids.push(block.id);
            yield message;
          }
          await claude.call("write_file", write.input, ids[0]);
          yield result();
        },
      ],
      { spy: true },
    );
    const replyIds = reports.map((r) => r.replyId);
    expect(new Set(replyIds).size).toBe(1);
    expect(reports.map((r) => (r.type === "replyCalls" ? r.calls.map((c) => c.name) : r.name))).toEqual([
      ["write_file"],
      ["Bash"],
      "write_file",
    ]);
  });
});

describe("a Claude subscription limit", () => {
  it.each(["rate_limit", "billing_error"])("pauses the Run on %s, with the reset time", async (error) => {
    const { record } = await run(step(), [
      failure(error, limitEvent("rejected", seconds), limitEvent("allowed", seconds + 999)),
    ]);
    expect(record.status).toBe("paused");
    expect(record.pendingResume).toEqual({
      step: "a",
      reason: `API said ${error}`,
      resetsAt: "2030-01-01T10:00:00.000Z",
    });
  });

  it("pauses without a reset time when none was reported", async () => {
    const { record } = await run(step(), [failure("rate_limit")]);
    expect(record.pendingResume).toEqual({ step: "a", reason: "API said rate_limit" });
  });

  it("fails the Step on any other error", async () => {
    const { record } = await run(step(), [failure("authentication_failed")]);
    expect(record.status).toBe("failed");
    expect(record.error).toContain("API said authentication_failed");
  });

  it("fails the Step on an error result", async () => {
    const { record } = await run(step(), [
      async function* (claude) {
        await claude.nextUser();
        yield result({}, { subtype: "error_during_execution", is_error: true, errors: ["boom"] });
      },
    ]);
    expect(record.error).toContain("boom");
  });
});

describe("Claude Code's models", () => {
  const models = [{ value: "opus", displayName: "Opus", description: "" }];

  it("are the ones it reports, asked without calling a model", async () => {
    const claude = fakeClaudeQuery([], SIGNED_IN, models);
    expect((await claudeCodeHost({ query: claude.query }).status!()).models).toEqual([{ id: "opus", name: "Opus" }]);
    expect(claude.probes[0].closed).toBe(true);
    expect(claude.sessions).toEqual([]);
  });

  it.each([
    ["a stored Console API key", { email: "a@b.c", apiKeySource: "/login managed key" }],
    ["an API key beside a subscription", { subscriptionType: "Claude Max", apiKeySource: "apiKeyHelper" }],
    ["a sign-in without a subscription", { email: "a@b.c", subscriptionType: "Claude API" }],
    ["another backend", { subscriptionType: "Claude Max", apiProvider: "bedrock" }],
    ["only an email", { email: "a@b.c" }],
  ])("are none with %s", async (_, account) => {
    const claude = fakeClaudeQuery([], account, models);
    expect((await claudeCodeHost({ query: claude.query }).status!()).models).toEqual([]);
  });

  it.each([
    ["a claude.ai login", { subscriptionType: "Claude Pro", apiProvider: "firstParty" }],
    ["a subscription token", { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiKeySource: "none" }],
  ])("are listed with %s", async (_, account) => {
    const claude = fakeClaudeQuery([], account, models);
    expect((await claudeCodeHost({ query: claude.query }).status!()).models).toHaveLength(1);
  });

  it("are none when signed out", async () => {
    const claude = fakeClaudeQuery([], { tokenSource: "none" }, models);
    expect((await claudeCodeHost({ query: claude.query }).status!()).models).toEqual([]);
  });
});

describe("Claude Code not signed in", () => {
  const yaml = step(`    evals:\n      - { id: e, type: judge, rubric: r, model: ${model} }\n`);
  const signedOut = { apiProvider: "firstParty", tokenSource: "none", apiKeySource: "none" };

  it("is a problem on the Workflow, which can't be run but can be saved", async () => {
    const { engine, probes, sessions } = await open(yaml, [], { account: signedOut });
    const [entry] = await engine.workflows();
    expect(entry.valid).toBe(false);
    expect(entry.issues).toEqual([
      {
        rule: "provider-unusable",
        step: "a",
        message:
          'Step "a" uses Provider "claude-code": Claude Code is not signed in with a Claude subscription. Run `claude` in a terminal and sign in with it.',
      },
    ]);
    await expect(engine.startRun("w", {})).rejects.toMatchObject({ code: "invalid-workflow" });
    const saved = await engine.saveWorkflow("w", entry.workflow);
    expect(saved.workflow?.steps[0].model.provider).toBe("claude-code");
    // Asked once, not once per validation, and no model session was started.
    expect(probes).toHaveLength(1);
    expect(probes[0].closed).toBe(true);
    expect(sessions).toEqual([]);
  });

  it("does not ask about a Workflow that does not use claude-code", async () => {
    const { engine, probes } = await open(
      "name: Api\nsteps:\n  - { id: a, instruction: x, model: { provider: ollama, name: m } }\n",
      [],
    );
    expect((await engine.workflows())[0].valid).toBe(true);
    expect(probes).toEqual([]);
  });

  it("starts its probe once per refresh, for the Provider list and the Workflow together", async () => {
    const { engine, probes } = await open(yaml, [], { account: SIGNED_IN });
    await engine.providers({ fresh: true });
    await engine.workflows();
    expect(probes).toHaveLength(1);
    await engine.providers({ fresh: true });
    expect(probes).toHaveLength(2);
  });

  it("is not reported when signed in", async () => {
    const { engine } = await open(yaml, [], { account: SIGNED_IN });
    expect((await engine.workflows())[0].valid).toBe(true);
  });
});

describe("an Eval judged by claude-code", () => {
  it("records its score", async () => {
    const yaml = step(`    evals:\n      - { id: tidy, type: judge, rubric: Is it tidy?, model: ${model} }\n`);
    const judge: FakeScript = async function* (claude) {
      await claude.nextUser();
      yield* reply({ text: '{"score": 0.5, "reason": "Half."}', usage: { input: 40, output: 6 } });
      yield result({ input: 40, output: 6, cost: 0.5 });
    };
    const { record, sessions } = await run(yaml, [says("Done."), judge]);
    expect(record.scores.a).toMatchObject([{ id: "tidy", score: 0.5, reason: "Half." }]);
    expect(record.scores.a[0]).toMatchObject({
      usage: { inputTokens: 40, outputTokens: 6 },
      cost: { costUsd: 0, credits: 0 },
    });
    expect(record.scores.a[0].cost.estimatedCostUsd).toBeGreaterThan(0);
    expect(sessions[1].options.allowedTools).toEqual([]);
    expect(sessions[1].options.mcpServers).toEqual({});
  });
});
