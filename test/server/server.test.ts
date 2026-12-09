import { writeFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

it("GET /api/inventory/events streams a new Inventory when a Resource file changes", async () => {
  ws = createFixtureWorkspace({ "AGENTS.md": "rules" });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  try {
    const res = await createApp(engine).request("/api/inventory/events");
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    writeFileSync(`${ws.dir}/AGENTS.md`, "edited in the IDE");
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("edited in the IDE")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    expect(text).toContain("data: ");
    await reader.cancel();
  } finally {
    await engine.close();
  }
});

it("GET /api/inventory returns the engine's Inventory unchanged", async () => {
  ws = createFixtureWorkspace({ "AGENTS.md": "rules", "a/AGENTS.md": "nested" });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  const res = await createApp(engine).request("/api/inventory");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(await engine.inventory());
});

it("creates, saves and deletes Workflows over HTTP", async () => {
  ws = createFixtureWorkspace();
  const engine = await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });
  try {
    const app = createApp(engine);
    const json = (method: string, body?: unknown) => ({
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const created = await app.request("/api/workflows", json("POST", { name: "Docs" }));
    expect(created.status).toBe(201);
    const entry = (await created.json()) as { id: string; workflow: { name: string } };
    expect(entry.id).toBe("docs");
    entry.workflow.name = "Docs v2";
    const saved = await app.request("/api/workflows/docs", json("PUT", entry.workflow));
    expect(((await saved.json()) as { workflow: { name: string } }).workflow.name).toBe("Docs v2");
    expect((await app.request("/api/workflows/docs", json("DELETE"))).status).toBe(200);
    expect((await app.request("/api/workflows/docs", json("DELETE"))).status).toBe(404);
  } finally {
    await engine.close();
  }
});

it("POST /api/workflows/:id/validation checks a draft as it would be saved, and saves nothing", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": "name: W\nsteps:\n  - { id: a, instruction: Do a., model: { name: m } }\n",
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  try {
    const app = createApp(engine);
    const saved = (await engine.workflows()).find((w) => w.id === "w")!.workflow!;
    // The Step is renamed and given a field declared twice, none of it saved.
    const twice = { name: "v", type: "text", required: true };
    const draft = { ...saved, steps: [{ ...saved.steps[0], id: "renamed", output: { fields: [twice, twice] } }] };
    const res = await app.request("/api/workflows/w/validation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft),
    });
    const body = (await res.json()) as { valid: boolean; problems: unknown[] };
    expect(body.valid).toBe(false);
    expect(body.problems).toEqual([
      expect.objectContaining({
        rule: "invalid-field",
        step: "renamed",
        field: "v",
        message: expect.stringMatching(/declared twice/),
      }),
    ]);
    // The file is as it was, and still valid.
    expect(((await (await app.request("/api/workflows/w/validation")).json()) as { valid: boolean }).valid).toBe(true);
  } finally {
    await engine.close();
  }
});
