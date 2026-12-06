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
  const post = (path: string, body: unknown) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { app, post, host };
}

it("POST /api/runs can start a Run that is not answering", async () => {
  const { post, host } = await setup();
  const res = await post("/api/runs", { workflowId: "w", inputs: {}, answering: false });
  const { id } = (await res.json()) as { id: string };
  await engine!.idle();
  const run = await engine!.getRun(id);
  expect(run?.answering).toBe(false);
  expect(run?.questions).toEqual([expect.objectContaining({ outcome: "no-operator" })]);
  expect(host.sessions[0].results[0].text).toContain("Decide for yourself");
});

it("POST /api/runs/:id/answering switches a waiting Run, and is refused for an unknown or a finished Run", async () => {
  const { post, host } = await setup();
  const { id } = (await (await post("/api/runs", { workflowId: "w", inputs: {} })).json()) as { id: string };
  for (let i = 0; i < 200; i++) {
    if ((await engine!.getRun(id))?.events.some((e) => e.type === "question-asked")) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  const bad = await post(`/api/runs/${id}/answering`, { answering: "no" });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({ code: "answering-required" });

  const res = await post(`/api/runs/${id}/answering`, { answering: false });
  expect(res.status).toBe(200);
  await engine!.idle();
  expect((await engine!.getRun(id))?.questions).toEqual([expect.objectContaining({ outcome: "no-operator" })]);
  expect(host.sessions[0].results[0].text).toContain("Decide for yourself");

  expect((await post("/api/runs/nope/answering", { answering: true })).status).toBe(404);
  const late = await post(`/api/runs/${id}/answering`, { answering: true });
  expect(late.status).toBe(409);
  expect(await late.json()).toMatchObject({ code: "run-not-active" });
});
