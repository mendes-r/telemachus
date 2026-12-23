import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { awaitAllCallbacks } from "@langchain/core/callbacks/promises";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { RunTree } from "langsmith";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEngine, type Engine, type RunEvent } from "../../src/engine/index.js";
import { createChatModel } from "../../src/engine/providers.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GIF, PNG } from "../support/images.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace | undefined;
let engine: Engine | undefined;
let server: Server | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const b64 = (image: Buffer) => image.toString("base64");
const ONE = `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: { provider: anthropic, name: m } }
`;
const BOUND = `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: { provider: anthropic, name: m } }
  - { id: b, instruction: Go on., model: { provider: anthropic, name: m } }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;
const ask = (id = "t1") =>
  new AIMessage({ content: "", tool_calls: [{ id, name: "ask_operator", args: { question: "How does it look?" } }] });

/** Runs the Workflow, answering its question with the image. */
async function answered(script: ScriptItem[], yaml = ONE, answer = "Like this") {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const model = new ScriptedChatModel(script);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  const { id, done } = await engine.startRun("w", {});
  await expect.poll(async () => (await engine!.getRun(id))!.events.some((e) => e.type === "question-asked")).toBe(true);
  await engine.answerRun(id, answer, [b64(PNG)]);
  return { model, record: await done };
}

const turns = (events: RunEvent[]) => events.filter((e) => e.type === "turn").map((e) => e.turn);
const leftOut = (events: RunEvent[]) => events.filter((e) => e.type === "image-left-out");
const imagesIn = (messages: BaseMessage[]) => JSON.stringify(messages.map((m) => m.content)).includes(b64(PNG));

describe("an API Provider is given an Answer's images", () => {
  it("in a message right after the tool's result, which holds the text", async () => {
    const { model, record } = await answered([ask(), new AIMessage("Seen.")]);
    expect(record.status).toBe("succeeded");
    const [told, shown] = model.calls[1]!.messages.slice(-2);
    expect(told).toBeInstanceOf(ToolMessage);
    expect(told!.content).toBe("Like this");
    expect(shown).toBeInstanceOf(HumanMessage);
    expect(shown!.content).toEqual([
      { type: "text", text: "[1 image, part of the Answer above]" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${b64(PNG)}` } },
    ]);
  });

  it("again at the same place in a Context Bound, as one message of the transcript", async () => {
    const { model, record } = await answered([ask(), new AIMessage("Seen."), new AIMessage("Too.")], BOUND);
    expect(record.status).toBe("succeeded");
    const messages = model.calls[2]!.messages;
    const at = messages.findIndex((m) => m instanceof ToolMessage);
    expect(messages[at]!.content).toBe("Like this");
    expect(messages[at + 1]!.content).toEqual(model.calls[1]!.messages.at(-1)!.content);
    expect(messages.filter((m) => imagesIn([m]))).toHaveLength(1);
    expect(messages[at + 2]!.content).toBe("Seen.");
  });
});

describe("the request each API Provider's client makes of it", () => {
  const image = b64(PNG);
  it.each([
    ["anthropic", { ANTHROPIC_API_KEY: "k" }, { type: "base64", media_type: "image/png", data: image }],
    ["openai", { OPENAI_API_KEY: "k" }, { url: `data:image/png;base64,${image}` }],
    [
      "azure-openai",
      { AZURE_OPENAI_API_KEY: "k", AZURE_OPENAI_API_INSTANCE_NAME: "i", AZURE_OPENAI_API_VERSION: "2024-10-21" },
      { url: `data:image/png;base64,${image}` },
    ],
    ["ollama", {}, [image]],
  ])("holds the image, on %s", async (provider, env, expected) => {
    const bodies: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
      bodies.push(input instanceof Request ? await input.text() : String(init?.body));
      return new Response(JSON.stringify({ error: { message: "stop here" } }), { status: 400 });
    });
    const model = createChatModel({ provider, model: "m" }, env);
    const messages = [
      new HumanMessage("Go."),
      ask(),
      new ToolMessage({ content: "Like this", tool_call_id: "t1", name: "ask_operator" }),
      new HumanMessage({
        content: [
          { type: "text", text: "[1 image]" },
          { type: "image_url", image_url: { url: `data:image/png;base64,${image}` } },
        ],
      }),
    ];
    await expect(model.stream(messages)).rejects.toThrow();
    expect(bodies[0]).toContain(JSON.stringify(expected));
  });
});

/** An error as an API's client throws it. */
const failure =
  (message: string, more: object = {}) =>
  () => {
    throw Object.assign(new Error(message), more);
  };

describe("an image an API Provider refuses", () => {
  it.each([
    [
      "Anthropic",
      '400 {"type":"error","error":{"message":"messages.2.content.0.image.source.base64: Could not process image"}}',
      { status: 400 },
    ],
    [
      "Anthropic, over size",
      "400 messages.1.content.1.image.source.base64: image exceeds 5 MB maximum: 6 bytes > 5 bytes",
      { status: 400 },
    ],
    [
      "Anthropic, over the size of a request",
      '413 {"error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}',
      { status: 413 },
    ],
    [
      "OpenAI",
      "400 You uploaded an unsupported image. Please make sure your image is valid.",
      { status: 400, code: "invalid_image_format" },
    ],
    [
      "OpenAI, a model without vision",
      "400 Invalid content type. image_url is only supported by certain models.",
      { status: 400, param: "messages.[3].content.[1].type" },
    ],
    ["Ollama", "this model does not support image input", { status_code: 400 }],
  ])("is left out, and the Run goes on: %s", async (_, message, more) => {
    const { model, record } = await answered([ask(), failure(message, more), new AIMessage("In words.")]);
    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(leftOut(record.events)).toEqual([{ type: "image-left-out", step: "a", why: "the Provider refused it" }]);
    expect(turns(record.events)).toEqual([1, 2]);
    expect(model.calls).toHaveLength(3);
    const again = model.calls[2]!.messages;
    expect(imagesIn(again)).toBe(false);
    expect(again.find((m) => m instanceof ToolMessage)!.content).toBe(
      "Like this\n[1 image left out: the Provider refused it]",
    );
  });

  it.each([
    ["a rate limit", "429 Too many requests: this organization's limit on images", { status: 429 }],
    ["a missing key", "401 invalid x-api-key", { status: 401 }],
    ["an outage that mentions images", "500 The image service is unavailable", { status: 500 }],
    [
      "a tool whose name mentions one",
      "400 Invalid schema for function 'get_image': unsupported type",
      { status: 400, param: "tools[0].function.parameters" },
    ],
    ["another parameter", "400 Unsupported parameter: 'max_tokens'", { status: 400, code: "unsupported_parameter" }],
    ["a lost connection", "Connection error.", {}],
    ["a context too long for the model", "400 prompt is too long: 250000 tokens > 200000 maximum", { status: 400 }],
  ])("is not blamed for %s: the call isn't made again and the Run fails with it", async (_, message, more) => {
    const { model, record } = await answered([ask(), failure(message, more), new AIMessage("never")]);
    expect(record.status).toBe("failed");
    expect(record.error).toContain(message);
    expect(model.calls).toHaveLength(2);
    expect(leftOut(record.events)).toEqual([]);
  });

  it("fails the Run when the call without it is refused too", async () => {
    const refused = failure("400 Could not process image", { status: 400 });
    const { model, record } = await answered([ask(), refused, refused, new AIMessage("never")]);
    expect(record.status).toBe("failed");
    expect(record.error).toContain("Could not process image");
    expect(model.calls).toHaveLength(3);
  });
});

describe("LangSmith, when the shell turns LangChain's tracing on", () => {
  it("is sent no call that holds an image, inside a Run either, and the others as before", async () => {
    let received = "";
    server = createServer((request, response) => {
      request.on("data", (chunk) => (received += String(chunk)));
      request.on("end", () => response.writeHead(200, { "content-type": "application/json" }).end("{}"));
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("LANGSMITH_ENDPOINT", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("LANGSMITH_API_KEY", "not-a-real-key");
    vi.stubEnv("LANGSMITH_TRACING", "true");
    vi.stubEnv("LANGCHAIN_TRACING_V2", "true");
    vi.stubEnv("LANGSMITH_DISABLE_RUN_COMPRESSION", "true");
    const { model } = await answered(
      [ask(), new AIMessage("REPLY-TO-THE-IMAGE"), new AIMessage("REPLY-IN-THE-BOUND")],
      BOUND,
    );
    await awaitAllCallbacks();
    await RunTree.getSharedClient().awaitPendingTraceBatches();
    // The first call holds no image: it shows that tracing is on.
    await expect.poll(() => received).toContain("How does it look?");
    expect(model.calls.slice(1).every((c) => imagesIn(c.messages))).toBe(true);
    expect(received).not.toContain(b64(PNG));
    expect(received).not.toContain(b64(GIF));
  });
});
