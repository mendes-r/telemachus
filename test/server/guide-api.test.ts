import { AIMessage } from "@langchain/core/messages";
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type GuideQuestion } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { ApiError, createApi } from "../../src/ui/api.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const spans = new InMemorySpanExporter();

async function clientWith(script: AIMessage[], files: Record<string, string> = {}) {
  ws = createFixtureWorkspace(files);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel(script),
    tracerProvider: new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(spans)] }),
  });
  const app = createApp(engine);
  return createApi({ fetch: async (url, init) => app.request(url, init), EventSource: undefined as never });
}

const question: GuideQuestion = {
  model: { provider: "anthropic", name: "m" },
  messages: [{ role: "designer", text: "How do I save?" }],
};

/** Every file in the Workspace, with its content, git's own files left out. */
const snapshot = (dir: string): Record<string, string> =>
  Object.fromEntries(
    (readdirSync(dir, { recursive: true }) as string[])
      .filter((p) => !p.startsWith(".git") && statSync(join(dir, p)).isFile())
      .map((p) => [p, readFileSync(join(dir, p), "utf8")]),
  );

it("serves the Guide's answer to the browser", async () => {
  const api = await clientWith([new AIMessage("Press Save.")]);
  expect(await api.guide.ask(question)).toEqual({ reply: "Press Save." });
});

it("hands the browser the reason when the Guide can't answer", async () => {
  const api = await clientWith([]);
  const failed = await api.guide.ask(question).catch((e) => e);
  expect(failed).toBeInstanceOf(ApiError);
  expect(failed).toMatchObject({ status: 502, code: "model-failed", message: expect.stringContaining("exhausted") });
});

it("leaves no Run, trace or file behind, and changes no Workflow", async () => {
  const api = await clientWith([new AIMessage("Press Save.")], {
    ".telemachus/workflows/w.yaml": "name: W\nsteps:\n  - { id: a, instruction: Do., model: { name: m } }\n",
  });
  const before = snapshot(ws.dir);

  await api.guide.ask(question);
  await engine.idle();

  expect(await engine.listRuns()).toEqual([]);
  expect((await engine.performance()).runs).toEqual([]);
  expect(spans.getFinishedSpans()).toEqual([]);
  expect(snapshot(ws.dir)).toEqual(before);
  expect(execFileSync("git", ["status", "--porcelain", "--ignored"], { cwd: ws.dir }).toString()).toBe("");
});
