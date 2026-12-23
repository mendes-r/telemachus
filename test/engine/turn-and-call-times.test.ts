import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEngine, type Engine, type HostAdapter, type RunEvent, type RunRecord } from "../../src/engine/index.js";
import type { SessionRequest } from "../../src/engine/host.js";
import { runState } from "../../src/engine/run-state.js";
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
    expect(ms(call.at) - ms(call.startedAt)).toBeLessThan(50);
  });

  it("keeps each its own times for calls that overlap", async () => {
    const overlapping: HostAdapter = {
      async startSession(request: SessionRequest) {
        return {
          async send() {
            request.turnStarted();
            await Promise.all(
              ["sleep 0.4", "sleep 0.1"].map((command) => request.callTool("run_command", { command })),
            );
            return "Done.";
          },
          async close() {},
        };
      },
    };
    const record = await (await start(overlapping)).handle.done;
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
