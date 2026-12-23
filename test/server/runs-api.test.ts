import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

async function appWith(env: Record<string, string>) {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/hello.yaml":
      "name: Hello\ninputs:\n  - { name: who, type: string }\nsteps:\n  - { id: greet, instruction: Greet.,  model: { name: m } }\n",
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env,
    chatModelFactory: () => new ScriptedChatModel([new AIMessage("Hi there")]),
  });
  return { engine, app: createApp(engine) };
}

const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/api/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

it("lists Workflows, starts a Run, streams its events over SSE and lists history", async () => {
  const { app } = await appWith({ ANTHROPIC_API_KEY: "k" });
  expect(await (await app.request("/api/workflows")).json()).toMatchObject([{ id: "hello", valid: true }]);

  const res = await post(app, { workflowId: "hello", inputs: { who: "Ada" } });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };

  const sse = await app.request(`/api/runs/${id}/events`);
  expect(sse.headers.get("content-type")).toContain("text/event-stream");
  const body = await sse.text(); // ends when the Run finishes
  const events = body
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => JSON.parse(l.slice(5)));
  expect(events.map((e) => e.type)).toEqual([
    "run-started",
    "step-started",
    "turn",
    "activity",
    "turn-ended",
    "step-output",
    "step-measured",
    "run-finished",
  ]);

  const run = await (await app.request(`/api/runs/${id}`)).json();
  expect(run).toMatchObject({ status: "succeeded", outputs: { greet: "Hi there" }, inputs: { who: "Ada" } });
  expect(await (await app.request("/api/runs")).json()).toMatchObject([{ id, status: "succeeded" }]);
});

it("GET /api/runs/events pushes the Run history when a Run changes, and is not taken for a Run id", async () => {
  const { app } = await appWith({ ANTHROPIC_API_KEY: "k" });
  const res = await app.request("/api/runs/events");
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const started = await post(app, { workflowId: "hello", inputs: { who: "Ada" } });
  const { id } = (await started.json()) as { id: string };

  const decoder = new TextDecoder();
  let text = "";
  while (!(text.includes(id) && text.includes('"status":"succeeded"'))) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  expect(text).toContain("event: runs");
  const lastRuns = JSON.parse(
    text
      .split("\n\n")
      .filter((b) => b.includes("event: runs"))
      .at(-1)!
      .split("data: ")[1],
  );
  expect(lastRuns).toMatchObject([{ id, status: "succeeded" }]);
  await reader.cancel();
});

it("ends a Run's event stream with run-finished even when it is opened just as the Run ends", async () => {
  const { engine, app } = await appWith({ ANTHROPIC_API_KEY: "k" });
  let openedInTheWindow = false;
  for (let attempt = 0; attempt < 5 && !openedInTheWindow; attempt++) {
    const { id } = await engine.startRun("hello", { who: "Ada" });
    // Poll until the Run's last Step is measured but its run-finished event has not been announced yet.
    for (;;) {
      const { events } = (await engine.getRun(id))!;
      const ended = events.some((e) => e.type === "run-finished");
      if (ended || events.some((e) => e.type === "step-measured")) {
        openedInTheWindow = !ended;
        break;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    const body = await (await app.request(`/api/runs/${id}/events`)).text();
    const types = body
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5)).type);
    expect(types.at(-1), `attempt ${attempt}`).toBe("run-finished");
    await engine.idle();
  }
  expect(openedInTheWindow, "never observed a Run between its last measurement and run-finished").toBe(true);
});

it("serves a finished Run's diff and lets the Operator discard its branch", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml":
      "name: W\nsteps:\n  - { id: s, instruction: Write., model: { name: m }, files: { write: true } }\n",
  });
  const write = new AIMessage({
    content: "",
    tool_calls: [
      { id: "c", name: "write_file", args: { path: "a.txt", content: "from the run\n" }, type: "tool_call" },
    ],
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([write, new AIMessage("done")]),
  });
  const app = createApp(engine);
  const { id } = (await (await post(app, { workflowId: "w", inputs: {} })).json()) as { id: string };

  await (await app.request(`/api/runs/${id}/events`)).text();

  const diff = await app.request(`/api/runs/${id}/diff`);
  expect(diff.status).toBe(200);
  expect(((await diff.json()) as { diff: string }).diff).toContain("+from the run");

  expect((await app.request(`/api/runs/${id}/discard`, { method: "POST" })).status).toBe(200);
  expect((await app.request(`/api/runs/${id}/diff`)).status).toBe(409);
  expect((await app.request("/api/runs/nope/diff")).status).toBe(404);
  expect((await app.request("/api/runs/nope/discard", { method: "POST" })).status).toBe(404);
});

it("answers 400 with the message and problems when a Run cannot start, 404 for unknown Runs", async () => {
  const { app } = await appWith({});
  const missingKey = await post(app, { workflowId: "hello", inputs: { who: "Ada" } });
  expect(missingKey.status).toBe(400);
  expect(await missingKey.json()).toMatchObject({
    code: "model-profile-unusable",
    error: expect.stringContaining("ANTHROPIC_API_KEY"),
  });

  expect((await app.request("/api/runs/nope")).status).toBe(404);
});

it("answers 400 invalid-inputs for an Input of the wrong type", async () => {
  const { app } = await appWith({ ANTHROPIC_API_KEY: "k" });
  const badInputs = await post(app, { workflowId: "hello", inputs: { who: 3 } });
  expect(badInputs.status).toBe(400);
  expect(await badInputs.json()).toMatchObject({ code: "invalid-inputs" });
});
