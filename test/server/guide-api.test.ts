import { serve } from "@hono/node-server";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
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
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";
import { StreamingChatModel, untilAborted } from "../support/streaming-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
let server: ReturnType<typeof serve> | undefined;
function hangUp() {
  (server as { closeAllConnections?: () => void } | undefined)?.closeAllConnections?.();
  server?.close();
  server = undefined;
}
afterEach(async () => {
  hangUp();
  await engine?.close();
  ws?.cleanup();
});

const spans = new InMemorySpanExporter();

async function clientWith(script: AIMessage[], files: Record<string, string> = {}) {
  ws = createFixtureWorkspace({ ...GUIDE_PROFILES, ...files });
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
  model: "anthropic",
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

/** The browser's client against a server that is really listening, so that hanging up is a real disconnect. */
async function listeningWith(model: BaseChatModel) {
  ws = createFixtureWorkspace(GUIDE_PROFILES);
  engine = await openEngine({ workspaceDir: ws.dir, env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => model });
  const app = createApp(engine);
  const port = await new Promise<number>((resolve) => {
    server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, (info) => resolve(info.port));
  });
  const to = (url: string) => `http://127.0.0.1:${port}${url}`;
  return createApi({ fetch: (url, init) => fetch(to(url), init), EventSource: undefined as never });
}

it("sends the browser the answer's text while it is being written", async () => {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const api = await listeningWith(
    new StreamingChatModel(async function* () {
      yield "Press\n";
      await finished;
      yield "Save.";
    }),
  );
  const heard: string[] = [];

  const answer = api.guide.ask(question, { onText: (delta) => heard.push(delta) });

  await expect.poll(() => heard).toEqual(["Press\n"]);
  finish();
  expect(await answer).toEqual({ reply: "Press\nSave." });
  expect(heard).toEqual(["Press\n", "Save."]);
});

it.each([
  ["after the first words", ["Press "]],
  ["before the first words", []],
])("ends the model call when the browser hangs up %s", async (_when, words) => {
  let call: AbortSignal | undefined;
  const api = await listeningWith(
    new StreamingChatModel(async function* (_messages, signal) {
      call = signal;
      yield* words;
      await untilAborted(signal);
    }),
  );
  const stop = new AbortController();
  const heard: string[] = [];

  const answer = api.guide.ask(question, { onText: (delta) => heard.push(delta), signal: stop.signal });
  const stopped = expect(answer).rejects.toMatchObject({ name: "AbortError" });
  await expect.poll(() => call && heard).toEqual(words);
  expect(call!.aborted).toBe(false);
  stop.abort();

  await stopped;
  await expect.poll(() => call!.aborted).toBe(true);
});

it("hands the browser the reason when an answer fails part-way, after what had arrived", async () => {
  const api = await listeningWith(
    new StreamingChatModel(async function* () {
      yield "Press ";
      throw new Error("529 overloaded");
    }),
  );
  const heard: string[] = [];

  const failed = await api.guide.ask(question, { onText: (delta) => heard.push(delta) }).catch((e) => e);

  expect(heard).toEqual(["Press "]);
  expect(failed).toBeInstanceOf(ApiError);
  expect(failed).toMatchObject({ status: 502, code: "model-failed", message: "529 overloaded" });
});
