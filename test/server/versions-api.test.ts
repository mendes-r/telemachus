import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const app = async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/work.yaml": "name: Work\nsteps:\n  - { id: work, instruction: W., model: { name: m } }\n",
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  return createApp(engine);
};

it("serves a Workflow's Workflow Versions", async () => {
  const res = await (await app()).request("/api/workflows/work/versions");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual([
    { commit: expect.any(String), date: expect.any(String), message: "fixture", changed: ["workflow"] },
  ]);
});

it("answers 404 for a Workflow that does not exist", async () => {
  const res = await (await app()).request("/api/workflows/nope/versions");
  expect(res.status).toBe(404);
});

it("refuses a request for another host", async () => {
  const res = await (await app()).request("/api/workflows/work/versions", { headers: { host: "evil.example" } });
  expect(res.status).toBe(403);
});
