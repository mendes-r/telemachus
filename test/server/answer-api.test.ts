import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { FakeHost } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

async function setup() {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": `
name: Asking
steps:
  - { id: a, instruction: Ask first., questions: true, model: { provider: claude-code, name: m } }
`,
  });
  const host = new FakeHost([{ calls: [{ name: "ask_operator", args: { question: "Which?" } }] }, { text: "done" }]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": host },
  });
  const app = createApp(engine);
  const handle = await engine.startRun("w", {});
  for (let i = 0; i < 200; i++) {
    if ((await engine.getRun(handle.id))?.events.some((e) => e.type === "question-asked")) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  const answer = (id: string, body: unknown = { answer: "this one" }) =>
    app.request(`/api/runs/${id}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { app, answer, id: handle.id, done: handle.done, host };
}

it("POST /api/runs/:id/answer answers the pending question, and a second answer is refused", async () => {
  const { answer, id, done, host } = await setup();
  const [first, second] = await Promise.all([answer(id), answer(id, { answer: "other" })]);
  expect(first.status).toBe(202);
  expect(second.status).toBe(409);
  expect(await second.json()).toMatchObject({ code: "not-awaiting-answer" });
  expect((await done).status).toBe("succeeded");
  expect(host.sessions[0].results[0].text).toBe("this one");
});

it("is refused with a code for an unknown Run, a Run that is not active, and a missing answer", async () => {
  const { answer, id, done, app } = await setup();
  const unknown = await answer("nope");
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toMatchObject({ code: "unknown-run" });

  const blank = await answer(id, {});
  expect(blank.status).toBe(400);
  expect(await blank.json()).toMatchObject({ code: "answer-required" });

  await app.request(`/api/runs/${id}/cancel`, { method: "POST" });
  await done;
  const late = await answer(id);
  expect(late.status).toBe(409);
  expect(await late.json()).toMatchObject({ code: "run-not-active" });
});
