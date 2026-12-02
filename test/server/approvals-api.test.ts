import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
// Wait until no Run is in flight, so cleanup does not race a final atomic write.
afterEach(async () => {
  await engine?.idle();
  engine = undefined;
  ws?.cleanup();
});

async function setup() {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/a.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  });
  const model = new ScriptedChatModel([
    new AIMessage("Draft v1"),
    new AIMessage("Draft v2"),
    new AIMessage("published"),
  ]);
  engine = await openEngine({ workspaceDir: ws.dir, env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => model });
  const app = createApp(engine);
  const started = await app.request("/api/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workflowId: "a" }),
  });
  const { id } = (await started.json()) as { id: string };
  return { app, id, engine };
}
const post = (app: ReturnType<typeof createApp>, path: string, body?: unknown) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
const waitFor = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 25));
};
const status = async (app: ReturnType<typeof createApp>, id: string) =>
  ((await (await app.request(`/api/runs/${id}`)).json()) as { status: string }).status;

it("lists pending approvals, approves, and rejects with a comment over HTTP", async () => {
  const { app, id } = await setup();
  await waitFor(async () => (await status(app, id)) === "paused");

  const pending = (await (await app.request("/api/approvals")).json()) as {
    runId: string;
    step: string;
    output: string;
  }[];
  expect(pending).toMatchObject([{ runId: id, step: "draft", output: "Draft v1", workflowName: "Approved" }]);

  expect((await post(app, `/api/runs/${id}/reject`, {})).status).toBe(400); // a comment is required
  expect((await post(app, `/api/runs/${id}/reject`, { comment: "Shorter" })).status).toBe(202);
  await waitFor(
    async () =>
      ((await (await app.request("/api/approvals")).json()) as { output: string }[])[0]?.output === "Draft v2",
  );
  expect(await (await app.request("/api/approvals")).json()).toMatchObject([{ output: "Draft v2" }]);

  expect((await post(app, `/api/runs/${id}/approve`)).status).toBe(202);
  await waitFor(async () => (await status(app, id)) === "succeeded");
  expect(await (await app.request("/api/approvals")).json()).toEqual([]);
  expect((await post(app, `/api/runs/${id}/approve`)).status).toBe(409);
  expect((await post(app, `/api/runs/nope/approve`)).status).toBe(404);
});

it("cancels a paused Run over HTTP", async () => {
  const { app, id } = await setup();
  await waitFor(async () => (await status(app, id)) === "paused");
  const res = await post(app, `/api/runs/${id}/cancel`);
  expect(res.status).toBe(200);
  expect(await status(app, id)).toBe("cancelled");
  expect((await post(app, `/api/runs/${id}/cancel`)).status).toBe(409);
});

it("an event stream opened after a resume keeps streaming until the Run pauses or ends again", async () => {
  const { app, id } = await setup();
  await waitFor(async () => (await status(app, id)) === "paused");
  await post(app, `/api/runs/${id}/approve`);
  const body = await (await app.request(`/api/runs/${id}/events`)).text(); // ends when the Run finishes
  const types = body
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => JSON.parse(l.slice(5)).type);
  expect(types.at(-1)).toBe("run-finished");
  expect(types).toContain("approval-decided");
});
