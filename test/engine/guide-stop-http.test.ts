// Stop must reach the Provider, not only Telemachus. These run each API Provider's real client against a local server
// that stands in for it, and watch the connection close. No real key is used and nothing leaves the machine.
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { createChatModel, openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";

let ws: FixtureWorkspace;
let engine: Engine;
let server: Server;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
  server?.closeAllConnections();
  server?.close();
  vi.unstubAllEnvs();
});

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** How each Provider starts a reply, and how it writes one more word of it. */
const REPLIES = {
  anthropic: {
    type: "text/event-stream",
    start:
      sse("message_start", {
        type: "message_start",
        message: { id: "m", type: "message", role: "assistant", content: [], model: "m", usage: { input_tokens: 1 } },
      }) +
      sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
    word: sse("content_block_delta", {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "word " },
    }),
  },
  openai: {
    type: "text/event-stream",
    start: "",
    word: `data: ${JSON.stringify({
      id: "c",
      object: "chat.completion.chunk",
      model: "m",
      choices: [{ index: 0, delta: { role: "assistant", content: "word " } }],
    })}\n\n`,
  },
  ollama: {
    type: "application/x-ndjson",
    start: "",
    word: `${JSON.stringify({ model: "m", message: { role: "assistant", content: "word " }, done: false })}\n`,
  },
};

/** Stands in for a Provider: `respond` writes what it will, and the stand-in says when the caller hangs up. */
async function fakeProvider(respond: (response: ServerResponse) => void) {
  let called = false;
  let hungUp = false;
  server = createServer((_request, response: ServerResponse) => {
    called = true;
    response.on("close", () => (hungUp = true));
    respond(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, called: () => called, hungUp: () => hungUp };
}

/** Writes a reply that never ends, a word every few milliseconds. */
const endlessProvider = (reply: (typeof REPLIES)[keyof typeof REPLIES]) =>
  fakeProvider((response) => {
    response.writeHead(200, { "content-type": reply.type });
    response.write(reply.start + reply.word);
    const writing = setInterval(() => response.write(reply.word), 10);
    response.on("close", () => clearInterval(writing));
  });

/** An engine whose API Providers are all reached at `url`. */
async function openAgainst(url: string) {
  vi.stubEnv("ANTHROPIC_BASE_URL", url);
  vi.stubEnv("OPENAI_BASE_URL", url);
  const env = { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k", OLLAMA_BASE_URL: url };
  ws = createFixtureWorkspace(GUIDE_PROFILES);
  engine = await openEngine({ workspaceDir: ws.dir, env, chatModelFactory: (spec) => createChatModel(spec, env) });
}

const question = (provider: string) => ({
  model: provider,
  messages: [{ role: "designer" as const, text: "How?" }],
});

it.each(["anthropic", "openai", "ollama"] as const)("hangs up on %s when the Guide is stopped", async (provider) => {
  const fake = await endlessProvider(REPLIES[provider]);
  await openAgainst(fake.url);
  const stop = new AbortController();
  let heard = "";

  const answer = engine.askGuide(question(provider), { onText: (delta) => (heard += delta), signal: stop.signal });
  const stopped = expect(answer).rejects.toMatchObject({ name: "AbortError" });
  await expect.poll(() => heard).toContain("word");
  expect(fake.hungUp()).toBe(false);
  stop.abort();

  await stopped;
  await expect.poll(fake.hungUp, { timeout: 5000 }).toBe(true);
});

// A Provider may say nothing for a long time: loading a model, or thinking before its next word.
const silent = ["anthropic", "openai", "ollama"].flatMap((provider) =>
  [false, true].map((begun) => ({ provider: provider as keyof typeof REPLIES, begun })),
);

it.each(silent)("hangs up on a silent $provider at once (reply begun: $begun)", async ({ provider, begun }) => {
  const reply = REPLIES[provider];
  const fake = await fakeProvider((response) => {
    if (!begun) return;
    response.writeHead(200, { "content-type": reply.type });
    response.write(reply.start + reply.word);
  });
  await openAgainst(fake.url);
  const stop = new AbortController();
  let heard = "";

  const answer = engine.askGuide(question(provider), { onText: (delta) => (heard += delta), signal: stop.signal });
  const stopped = expect(answer).rejects.toMatchObject({ name: "AbortError" });
  await expect.poll(() => (begun ? heard.includes("word") : fake.called())).toBe(true);
  stop.abort();

  await expect.poll(fake.hungUp, { timeout: 3000 }).toBe(true);
  await stopped;
});
