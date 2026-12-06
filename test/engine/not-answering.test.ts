import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type RunEvent } from "../../src/engine/index.js";
import { reduceRun } from "../../src/ui/run-model.js";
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
const ASKING = `
name: Asking
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
`;
const ask = (question = "Which version?"): FakeTurn => ({ calls: [{ name: "ask_operator", args: { question } }] });

async function start(script: FakeTurn[], opts?: { answering?: boolean }, yaml = ASKING) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const host = new FakeHost([...script]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": host },
  });
  const handle = await engine.startRun("w", {}, opts);
  return { engine, host, id: handle.id, done: handle.done };
}

const events = async (e: Engine, id: string): Promise<RunEvent[]> => (await e.getRun(id))?.events ?? [];
async function waitUntil(check: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
}
const waitForQuestions = (e: Engine, id: string, n = 1) =>
  waitUntil(async () => (await events(e, id)).filter((ev) => ev.type === "question-asked").length >= n);

describe("a Run that is not answering", () => {
  it("is answering unless started otherwise", async () => {
    const { engine, id, done } = await start([{ text: "ok" }]);
    await done;
    expect((await engine.getRun(id))?.answering).not.toBe(false);
    expect(reduceRun(await events(engine, id)).answering).toBe(true);
  });

  it("answers a waiting question with no-operator the moment the switch is flipped", async () => {
    const { engine, host, id, done } = await start([ask(), { text: "Assumed." }]);
    await waitForQuestions(engine, id);
    await engine.setRunAnswering(id, false);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions[0].results[0].text).toContain("Decide for yourself");
    expect(record.questions).toEqual([expect.objectContaining({ outcome: "no-operator" })]);
    expect(record.answering).toBe(false);
    expect(reduceRun(record.events).answering).toBe(false);
  });

  it("is refused for an unknown Run and for a finished one", async () => {
    const { engine, id, done } = await start([{ text: "ok" }]);
    await done;
    await expect(engine.setRunAnswering("nope", false)).rejects.toMatchObject({ code: "unknown-run" });
    await expect(engine.setRunAnswering(id, false)).rejects.toMatchObject({ code: "run-not-active" });
  });

  it("keeps the setting through a pause, and can be switched while paused", async () => {
    const yaml = `
name: Guarded
steps:
  - { id: a, instruction: Go., model: ${model} }
  - { id: b, instruction: Ask first., questions: true, model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`;
    const { engine, id, done } = await start([{ text: "A" }, ask(), { text: "B" }], { answering: false }, yaml);
    const paused = await done;
    expect(paused.status).toBe("paused");
    expect(paused.answering).toBe(false);

    await engine.setRunAnswering(id, true);
    expect((await engine.getRun(id))?.answering).toBe(true);
    await engine.setRunAnswering(id, false);
    const stored = await engine.getRun(id);
    expect(stored?.answering).toBe(false);
    expect(reduceRun(stored!.events).answering).toBe(false);

    const record = await (await engine.approveRun(id)).done;
    expect(record.status).toBe("succeeded");
    expect(record.questions).toEqual([expect.objectContaining({ outcome: "no-operator" })]);
  });
});
