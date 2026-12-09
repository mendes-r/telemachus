import { afterEach, beforeEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
beforeEach(async () => {
  ws = createFixtureWorkspace({ "AGENTS.md": "rules" });
  engine = await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });
});
afterEach(async () => {
  await engine.close();
  ws.cleanup();
});

const createWorkflow = (headers: Record<string, string>) =>
  createApp(engine).request("http://localhost:4300/api/workflows", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ name: "Docs" }),
  });

it("refuses a request addressed to a name that is not this machine, as DNS rebinding would send", async () => {
  const res = await createApp(engine).request("http://evil.example:4300/api/inventory", {
    headers: { host: "evil.example:4300" },
  });
  expect(res.status).toBe(403);
});

it("refuses a change sent by a page on another site", async () => {
  const res = await createWorkflow({ host: "localhost:4300", origin: "https://evil.example" });
  expect(res.status).toBe(403);
  expect(await engine.workflows()).toEqual([]);
});

it("refuses a change sent as text/plain by a page on another site", async () => {
  const res = await createApp(engine).request("http://localhost:4300/api/workflows", {
    method: "POST",
    headers: { host: "localhost:4300", origin: "http://localhost:9999", "content-type": "text/plain" },
    body: JSON.stringify({ name: "Docs" }),
  });
  expect(res.status).toBe(403);
});

it("accepts a change from its own page, on localhost or 127.0.0.1", async () => {
  expect((await createWorkflow({ host: "localhost:4300", origin: "http://localhost:4300" })).status).toBe(201);
  const again = await createApp(engine).request("http://127.0.0.1:4300/api/workflows", {
    method: "POST",
    headers: { host: "127.0.0.1:4300", origin: "http://127.0.0.1:4300", "content-type": "application/json" },
    body: JSON.stringify({ name: "Notes" }),
  });
  expect(again.status).toBe(201);
});

it("accepts a client that sends no Origin, such as curl", async () => {
  expect((await createWorkflow({ host: "localhost:4300" })).status).toBe(201);
});
