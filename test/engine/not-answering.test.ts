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

  it("returns ask_operator at once with 'decide for yourself', recorded as no-operator with zero time waited", async () => {
    const { host, done } = await start([ask(), { text: "Assumed 1.0." }], { answering: false });
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(record.answering).toBe(false);
    expect(host.sessions[0].request.tools.map((t) => t.name)).toContain("ask_operator");
    expect(host.sessions[0].results[0].text).toContain("Decide for yourself");
    expect(host.sessions[0].results[0].isError).toBeFalsy();
    expect(record.questions).toEqual([
      expect.objectContaining({ question: "Which version?", outcome: "no-operator", waitedMs: 0 }),
    ]);
    expect(record.questions[0].answer).toContain("Decide for yourself");
    expect(reduceRun(record.events).question).toBeUndefined();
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

  it("refuses a second ask in the same attempt, recorded as refused; a new attempt may ask again", async () => {
    const yaml = `
name: Retry
steps:
  - { id: a, instruction: Ask first., questions: true, maxAttempts: 2, model: ${model}, output: { type: json, schema: { type: object, properties: { n: { type: number } }, required: [n] } } }
  - { id: b, instruction: Next., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`;
    const { host, done } = await start(
      [
        ask("one"),
        ask("two"),
        { calls: [{ name: "extract", args: { n: "bad" } }] },
        ask("three"),
        { calls: [{ name: "extract", args: { n: 1 } }] },
        { text: "B" },
      ],
      { answering: false },
      yaml,
    );
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(record.questions.map((q) => [q.question, q.outcome])).toEqual([
      ["one", "no-operator"],
      ["two", "refused"],
      ["three", "no-operator"],
    ]);
    const refused = host.sessions[0].results[1];
    expect(refused.isError).toBe(true);
    // The Operator may have switched answering back on by now, so the text must not say they are not answering.
    expect(refused.text).toContain("closed for the rest of this attempt");
    expect(refused.text).not.toContain("not answering");
    // Every ask counts as an Operator Question asked, refused ones too.
    expect(record.measurements.steps.a.questions).toBe(3);
    expect(record.questions[1].waitedMs).toBe(0);
  });

  it("can be switched back on while running: later questions wait again", async () => {
    const yaml = `
name: Two
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
  - { id: b, instruction: Again., questions: true, model: ${model} }
transitions:
  - { from: a, to: b }
`;
    const { engine, id, done } = await start([ask("one"), { text: "A" }, ask("two"), { text: "B" }], undefined, yaml);
    await waitForQuestions(engine, id);
    await engine.setRunAnswering(id, false);
    await engine.setRunAnswering(id, true);
    await waitForQuestions(engine, id, 2);
    expect(reduceRun(await events(engine, id)).question).toMatchObject({ question: "two" });
    await engine.answerRun(id, "yes");
    const record = await done;
    expect(record.questions.map((q) => q.outcome)).toEqual(["no-operator", "answered"]);
    expect(record.answering).toBe(true);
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
