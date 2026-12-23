import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEngine, type Engine, type HostAdapter, type RunEvent, type RunRecord } from "../../src/engine/index.js";
import type { SessionRequest } from "../../src/engine/host.js";
import { runState } from "../../src/engine/run-state.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const workflow = (extra = "") => `
name: Timed
steps:
  - id: a
    instruction: Do the work.
    model: { provider: claude-code, name: sonnet }
    files: { write: true }
    shell: true
    skills: { available: [extra] }
${extra}`;

async function start(host: HostAdapter, yaml = workflow()) {
  ws = createFixtureWorkspace({
    ".claude/skills/extra/SKILL.md": "---\nname: extra\ndescription: About extra\n---\n\nBody.\n",
    ".mcp.json": JSON.stringify({ mcpServers: { srv: fixtureServer("hang") } }),
    ".telemachus/workflows/w.yaml": yaml,
  });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": host },
  });
  return { engine, handle: await engine.startRun("w", {}) };
}
const run = async (script: FakeTurn[], yaml?: string) =>
  (await start(new FakeHost(script), yaml)).handle.done as Promise<RunRecord>;

/** A host whose model asks for all these calls at once, in one Turn. */
const overlapping = (calls: { name: string; args: unknown }[]): HostAdapter => ({
  async startSession(request: SessionRequest) {
    return {
      async send() {
        request.turnStarted();
        await Promise.all(calls.map((c) => request.callTool(c.name, c.args)));
        return "Done.";
      },
      async close() {},
    };
  },
});
const commands = (...all: string[]) => all.map((command) => ({ name: "run_command", args: { command } }));

const search: FakeTurn = { calls: [{ name: "search", args: { pattern: "x" } }] };
const sleep = (seconds: number): FakeTurn => ({
  calls: [{ name: "run_command", args: { command: `sleep ${seconds}` } }],
});
type Of<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;
const of = <T extends RunEvent["type"]>(record: RunRecord, type: T) =>
  record.events.filter((e): e is Of<T> => e.type === type);
const turnEvents = (record: RunRecord) =>
  record.events.flatMap((e): (number | "ended")[] =>
    e.type === "turn" ? [e.turn] : e.type === "turn-ended" ? ["ended"] : [],
  );
const ms = (at: string | undefined) => Date.parse(at!);

describe("the times of Turns", () => {
  it("says when each Turn started, and when the last one of the attempt ended", async () => {
    const record = await run([sleep(0.1), { text: "Done." }]);
    expect(turnEvents(record)).toEqual([1, 2, "ended"]);
    const [first, second] = of(record, "turn");
    const [ended] = of(record, "turn-ended");
    // The first Turn ends as the second starts, so it holds the time of the command it asked for.
    expect(ms(second.at) - ms(first.at)).toBeGreaterThanOrEqual(95);
    expect(ms(ended.at)).toBeGreaterThanOrEqual(ms(second.at));
    expect(ms(ended.at)).toBeLessThanOrEqual(ms(of(record, "step-output")[0].at));
  });

  it.each<[string, FakeTurn[], string | undefined, (number | "ended")[]]>([
    ["is cut by the Turn limit", [search, search, search], workflow("maxTurns: 2\n"), [1, 2, "ended"]],
    ["meets a subscription limit", [search, { limit: { reason: "Weekly limit" } }], undefined, [1, 2, "ended"]],
    ["fails", [search, { fails: new Error("boom") }], undefined, [1, 2, "ended"]],
  ])("says when the last Turn ended when it %s", async (_, script, yaml, expected) => {
    const record = await run(script, yaml);
    expect(record.status).not.toBe("succeeded");
    expect(turnEvents(record)).toEqual(expected);
    expect(of(record, "turn-ended")[0].at).toEqual(expect.any(String));
  });

  it("ends the last Turn of each attempt", async () => {
    const yaml = workflow(
      "    output: { type: json, schema: { type: object, properties: { n: { type: number } }, required: [n] } }\n",
    );
    const extract = (n: unknown): FakeTurn => ({ calls: [{ name: "extract", args: { n } }] });
    const record = await run([extract("no"), extract(1)], yaml);
    expect(record.status).toBe("succeeded");
    expect(turnEvents(record)).toEqual([1, "ended", 1, "ended"]);
  });

  it("ends the Turn under way when the Run is cancelled", async () => {
    const { engine, handle } = await start(new FakeHost([sleep(5)]));
    await vi.waitFor(async () => expect(turnEvents((await engine.getRun(handle.id))!)).toEqual([1]));
    const cancelled = Date.now();
    await engine.cancelRun(handle.id);
    const record = await handle.done;
    expect(record.status).toBe("cancelled");
    expect(turnEvents(record)).toEqual([1, "ended"]);
    expect(ms(of(record, "turn-ended")[0].at)).toBeGreaterThanOrEqual(cancelled);
    expect(ms(of(record, "turn-ended")[0].at)).toBeLessThanOrEqual(ms(record.finishedAt));
  });
});

describe("the times of tool calls", () => {
  it("says when a call started and ended, one that failed included", async () => {
    const failing = { calls: [{ name: "run_command", args: { command: "sleep 0.1; exit 3" } }] };
    const record = await run([failing, { text: "Done." }]);
    const [call] = of(record, "tool-call");
    expect(call.failed).toBe(true);
    expect(ms(call.at) - ms(call.startedAt)).toBeGreaterThanOrEqual(95);
    expect(ms(call.startedAt)).toBeGreaterThanOrEqual(ms(of(record, "turn")[0].at));
  });

  it("gives a refused call, which takes no time, its times too", async () => {
    const record = await run([{ calls: [{ name: "rm" }] }, { text: "Done." }]);
    const [call] = of(record, "tool-call");
    expect(call).toMatchObject({ refused: true, startedAt: expect.any(String), at: expect.any(String) });
    expect(call.at).toBe(call.startedAt);
  });

  it("keeps each its own times for calls that overlap", async () => {
    const record = await (await start(overlapping(commands("sleep 0.4", "sleep 0.1")))).handle.done;
    const calls = of(record, "tool-call");
    const [short, long] = calls;
    // Kept in the order they ended.
    expect(calls.map((c) => (c.args as { command: string }).command)).toEqual(["sleep 0.1", "sleep 0.4"]);
    expect(ms(long.startedAt)).toBeLessThan(ms(short.at));
    expect(ms(short.at) - ms(short.startedAt)).toBeGreaterThanOrEqual(95);
    expect(ms(long.at) - ms(long.startedAt)).toBeGreaterThanOrEqual(395);
    expect(ms(short.at)).toBeLessThan(ms(long.at));
  });

  it("says when a skill was asked for, which is a tool call too", async () => {
    const load = (name: string) => ({ name: "load_skill", args: { name } });
    const record = await run([{ calls: [load("extra"), load("secret")] }, { text: "Done." }]);
    expect(of(record, "skill-loaded")).toMatchObject([{ skill: "extra", at: expect.any(String) }]);
    expect(of(record, "skill-refused")).toMatchObject([{ skill: "secret", at: expect.any(String) }]);
  });
});

describe("a tool call under way when the Run is cancelled", () => {
  /** Cancels the Run once `ready` says its calls are under way. */
  async function cancelled(host: HostAdapter, ready: (record: RunRecord) => unknown, yaml?: string) {
    const { engine, handle } = await start(host, yaml);
    await vi.waitFor(async () => expect(await ready((await engine.getRun(handle.id))!)).toBeTruthy(), 10_000);
    const at = Date.now();
    await engine.cancelRun(handle.id);
    const record = await handle.done;
    expect(record.status).toBe("cancelled");
    // What the stopped calls do afterwards adds nothing.
    await new Promise((r) => setTimeout(r, 100));
    expect((await engine.getRun(handle.id))!.events).toEqual(record.events);
    return { record, at };
  }
  const has = (record: RunRecord, file: string) => existsSync(join(ws.dir, record.worktree!, file));

  it("is kept with its own times, as failed, before the Turn ends, and once when calls overlap", async () => {
    const calls = commands("true", "touch one; sleep 30", "sleep 0.2; touch two; sleep 30");
    const { record, at } = await cancelled(
      overlapping(calls),
      (r) => has(r, "one") && has(r, "two") && of(r, "tool-call").length === 1,
    );
    const [done, ...stopped] = of(record, "tool-call");
    expect(done.args).toEqual(calls[0].args);
    expect(done.failed).toBeUndefined();
    expect(stopped.map((c) => c.args)).toEqual([calls[1].args, calls[2].args]);
    for (const call of stopped) {
      expect(call).toMatchObject({ failed: true, result: "The Run was cancelled before this call ended." });
      expect(ms(call.startedAt)).toBeLessThanOrEqual(at - 195);
      expect(ms(call.at)).toBeGreaterThanOrEqual(at);
    }
    const types = record.events.map((e) => e.type);
    expect(types.lastIndexOf("tool-call")).toBeLessThan(types.indexOf("turn-ended"));
  });

  it("is kept for an MCP tool too", async () => {
    const mcp = workflow("    mcpTools: [{ server: srv, tool: hang }]\n");
    const turn: FakeTurn = { calls: [{ name: "srv__hang", args: { text: "x" } }] };
    // The server says nothing of a call it holds, so give the call the time to reach it.
    const { record } = await cancelled(
      new FakeHost([turn]),
      (r) => of(r, "turn").some((t) => Date.now() - ms(t.at) > 200),
      mcp,
    );
    expect(of(record, "tool-call")).toMatchObject([{ tool: "srv__hang", failed: true, startedAt: expect.any(String) }]);
  });

  it("is not kept for a question to the Operator, whose time the question itself has", async () => {
    const asks: FakeTurn = { calls: [{ name: "ask_operator", args: { question: "Which?" } }] };
    const { record } = await cancelled(
      new FakeHost([asks]),
      (r) => of(r, "question-asked").length,
      workflow("    questions: true\n"),
    );
    expect(of(record, "question-answered")).toMatchObject([{ outcome: "cancelled" }]);
    expect(of(record, "tool-call")).toEqual([]);
    expect(turnEvents(record)).toEqual([1, "ended"]);
  });

  it("adds nothing to a Run cancelled while it is paused", async () => {
    const { engine, handle } = await start(new FakeHost([search, { limit: { reason: "Weekly limit" } }]));
    const before = structuredClone((await handle.done).events);
    const record = await engine.cancelRun(handle.id);
    expect(record.events).toEqual([...before, expect.objectContaining({ type: "run-finished", status: "cancelled" })]);
  });
});

it("reads a Run saved before Turns and tool calls had times as it was saved", async () => {
  const { engine, handle } = await start(new FakeHost([search, { text: "Done." }]));
  const saved = structuredClone(await handle.done);
  saved.events = saved.events.flatMap((e): RunEvent[] => {
    if (e.type === "turn-ended") return [];
    if (e.type !== "turn" && e.type !== "tool-call") return [e];
    const { at: _at, ...rest } = e;
    if (rest.type === "tool-call") delete rest.startedAt;
    return [rest];
  });
  writeFileSync(join(ws.dir, ".telemachus/runs", `${saved.id}.json`), JSON.stringify(saved));
  const read = (await engine.getRun(saved.id))!;
  expect(read).toEqual(saved);
  expect(runState(read.events)).toEqual(runState((await handle.done).events));
});
