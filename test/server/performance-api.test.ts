import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

it("serves the engine's performance figures at /api/performance", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/a.yaml": "name: A\nsteps:\n  - { id: s, instruction: Go., model: { name: m } }\n",
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([new AIMessage("ok")]),
  });
  await (
    await engine.startRun("a", {})
  ).done;

  const res = await createApp(engine).request("/api/performance");
  expect(res.status).toBe(200);
  const body = (await res.json()) as { runs: unknown[] };
  expect(body).toEqual(JSON.parse(JSON.stringify(await engine.performance())));
  expect(body.runs).toHaveLength(1);
});
