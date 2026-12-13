// LangChain sends every model call to LangSmith when the shell asks it to. A conversation with the Guide is never
// traced. A local server stands in for LangSmith: the real service is never reached.
import { awaitAllCallbacks } from "@langchain/core/callbacks/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
// Installed with @langchain/core, which is what would trace.
import { RunTree } from "langsmith";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { StreamingChatModel } from "../support/streaming-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
let server: Server;
/** What the stand-in was sent. */
let received = "";

const model = new StreamingChatModel(async function* () {
  yield "Press Save.";
});
const flush = async () => {
  await awaitAllCallbacks();
  await RunTree.getSharedClient().awaitPendingTraceBatches();
};

beforeAll(async () => {
  server = createServer((request, response) => {
    received += `${request.method} ${request.url}\n`;
    request.on("data", (chunk) => (received += String(chunk)));
    request.on("end", () => response.writeHead(200, { "content-type": "application/json" }).end("{}"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("LANGSMITH_ENDPOINT", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("LANGSMITH_API_KEY", "not-a-real-key");
  vi.stubEnv("LANGSMITH_TRACING", "true");
  vi.stubEnv("LANGCHAIN_TRACING_V2", "true");
  // So that the bodies can be read.
  vi.stubEnv("LANGSMITH_DISABLE_RUN_COMPRESSION", "true");
  ws = createFixtureWorkspace(GUIDE_PROFILES);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
});
afterAll(async () => {
  await engine?.close();
  ws?.cleanup();
  server?.closeAllConnections();
  server?.close();
  vi.unstubAllEnvs();
});

it("sends nothing of a conversation with the Guide to LangSmith, though other model calls are traced", async () => {
  await engine.askGuide({
    model: "anthropic",
    messages: [{ role: "designer", text: "GUIDE-QUESTION" }],
  });
  await flush();
  expect(received).toBe("");

  // The stand-in would have seen it: the same model, called outside the Guide, is traced.
  for await (const _chunk of await model.stream("OUTSIDE-THE-GUIDE"));
  await flush();
  await expect.poll(() => received).toContain("OUTSIDE-THE-GUIDE");
  expect(received).not.toContain("GUIDE-QUESTION");
});
