import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { afterEach, describe, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { openEngine, type Engine, type RunEvent } from "../../src/engine/index.js";
import { fakeClaudeQuery, reply, result, type FakeScript } from "../support/fake-claude-query.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GIF, JPEG, PNG, WEBP } from "../support/images.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const model = "{ provider: claude-code, name: m }";
const ONE = `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
`;
const FIELDS = `name: W
maxAttempts: 2
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model}, output: { fields: [{ name: title, type: text }] } }
`;
const CHAIN = `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
  - { id: b, instruction: Inside., model: ${model} }
  - { id: c, instruction: Outside., model: ${model} }
transitions:
  - { from: a, to: b }
  - { from: b, to: c }
contextBounds:
  - { id: g, steps: [a, b] }
`;
const APPROVED = `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: ${model} }
  - { id: b, instruction: After., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`;

const ask: FakeTurn = { calls: [{ name: "ask_operator", args: { question: "What does it look like?" } }] };
const b64 = (image: Buffer) => image.toString("base64");

async function open(host: FakeHost | ReturnType<typeof claudeCodeHost>, more: object = {}) {
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": host },
    ...more,
  });
  return engine;
}

async function start(yaml: string, script: FakeTurn[], { seesImages = true, blind = [] as string[], more = {} } = {}) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const host = new FakeHost(script, { seesImages, blind });
  const opened = await open(host, more);
  const handle = await opened.startRun("w", {});
  return { host, engine: opened, id: handle.id, done: handle.done };
}

const eventsOf = async (e: Engine, id: string): Promise<RunEvent[]> => (await e.getRun(id))?.events ?? [];
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 400 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
}
const asked = (e: Engine, id: string, n = 1) =>
  until(async () => (await eventsOf(e, id)).filter((x) => x.type === "question-asked").length >= n);
const paused = (e: Engine, id: string) => until(async () => (await e.getRun(id))?.status === "paused");

/** Every file under a directory that holds the image, as bytes or as the text it travels as. */
function filesHolding(dir: string, image: Buffer): string[] {
  const text = b64(image);
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
    .filter((file) => {
      const held = readFileSync(file);
      return held.includes(image) || held.includes(text);
    });
}

describe("the Step that asked", () => {
  it("is given the Answer's images with its text", async () => {
    const { engine, host, id, done } = await start(ONE, [ask, { text: "Seen." }]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG), b64(JPEG)]);
    expect((await done).status).toBe("succeeded");
    expect(host.sessions[0].results[0]).toMatchObject({
      text: "Like this",
      images: [
        { type: "image/png", size: PNG.length, data: b64(PNG) },
        { type: "image/jpeg", size: JPEG.length, data: b64(JPEG) },
      ],
    });
  });

  it("is told what it was given when the Answer is images alone", async () => {
    const { engine, host, id, done } = await start(ONE, [ask, { text: "Seen." }]);
    await asked(engine, id);
    await engine.answerRun(id, "  ", [b64(GIF)]);
    const record = await done;
    expect(host.sessions[0].results[0]).toMatchObject({
      text: "The Operator answered with 1 image.",
      images: [{ type: "image/gif" }],
    });
    expect(record.questions).toMatchObject([{ answer: "", images: [{ type: "image/gif", size: GIF.length }] }]);
  });

  it("is given them again when it is retried", async () => {
    const { engine, host, id, done } = await start(FIELDS, [
      ask,
      { calls: [{ name: "extract", args: { title: 42 } }] },
      { calls: [{ name: "extract", args: { title: "ok" } }] },
    ]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    expect((await done).status).toBe("succeeded");
    const again = host.sessions[1].delivered[0].find((m) => typeof m !== "string");
    expect(again).toMatchObject({ images: [{ type: "image/png", data: b64(PNG) }] });
    expect(again).toMatchObject({ text: expect.stringContaining("Like this") });
  });

  it("is given them again when it is resumed after a pause", async () => {
    const { engine, host, id, done } = await start(ONE, [ask, { limit: { reason: "limit" } }, { text: "Seen." }]);
    await asked(engine, id);
    await engine.answerRun(id, "", [b64(WEBP)]);
    await done;
    expect((await (await engine.resumeRun(id)).done).status).toBe("succeeded");
    expect(host.sessions[1].delivered[0]).toMatchObject([{ images: [{ type: "image/webp", data: b64(WEBP) }] }]);
  });

  it("is told they are no longer available when it runs again after a restart", async () => {
    const first = await start(ONE, [ask, { limit: { reason: "limit" } }]);
    await asked(first.engine, first.id);
    await first.engine.answerRun(first.id, "Like this", [b64(PNG)]);
    await first.done;
    await first.engine.close();
    const host = new FakeHost([{ text: "Done without." }], { seesImages: true });
    const again = await open(host);
    expect((await (await again.resumeRun(first.id)).done).status).toBe("succeeded");
    const [told] = host.sessions[0].sent[0];
    expect(told).toContain("Like this");
    expect(told).toContain("1 image, no longer available");
  });
});

describe("the other Steps", () => {
  it("see them only inside the Context Bound, through the context they share", async () => {
    const { engine, host, id, done } = await start(CHAIN, [ask, { text: "A" }, { text: "B" }, { text: "C" }]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.error).toBeUndefined();
    const prior = host.sessions[1].request.priorMessages!;
    expect(prior.find((m) => m.role === "tool")).toMatchObject({ images: [{ type: "image/png", data: b64(PNG) }] });
    expect(host.sessions[2].request.priorMessages).toBeUndefined();
    expect(JSON.stringify(host.sessions[2].delivered)).not.toContain(b64(PNG));
  });
});

describe("an Answer's images leave nothing on disk", () => {
  it("neither in the Run record, a checkpoint nor the worktree, nor in a trace", async () => {
    const exporter = new InMemorySpanExporter();
    const tracerProvider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    const { engine, id, done } = await start(
      CHAIN.replace("{ from: b, to: c }", "{ from: b, to: c, guard: { type: operator-approval } }"),
      [ask, { text: "A" }, { text: "B" }, { text: "C" }],
      { more: { tracerProvider } },
    );
    const heard: RunEvent[] = [];
    await engine.subscribe(id, (e) => heard.push(e));
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    await done;
    // Paused after the bound: its transcript is in the checkpoint, and the images are still held.
    expect((await engine.getRun(id))!.status).toBe("paused");
    expect(filesHolding(ws.dir, PNG)).toEqual([]);
    const [image] = (await engine.getRun(id))!.questions[0].images!;
    expect(engine.answerImage(id, image.id)).toMatchObject({ type: "image/png", data: b64(PNG) });
    await (
      await engine.approveRun(id)
    ).done;
    expect(filesHolding(ws.dir, PNG)).toEqual([]);
    const spans = exporter.getFinishedSpans().map(({ name, attributes, events, status }) => ({
      name,
      attributes,
      events,
      status,
    }));
    expect(spans.length).toBeGreaterThan(0);
    for (const said of [spans, heard]) expect(JSON.stringify(said)).not.toContain(b64(PNG));
    // The Run is over, so they are gone from memory too.
    expect(engine.answerImage(id, image.id)).toBeUndefined();
  });

  it("nor in a session Claude Code keeps: one that may hold an image is never kept nor resumed", async () => {
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": CHAIN });
    const seen: { type: string; text?: string; source?: unknown }[][] = [];
    const given: unknown[] = [];
    const scripts: FakeScript[] = [
      async function* (claude) {
        await claude.nextContent();
        yield* reply({ toolUses: [{ name: "mcp__tm__ask_operator", input: { question: "Q" } }] });
        given.push(...(await claude.call("ask_operator", { question: "Q" })).content);
        yield* reply({ text: "A" });
        yield result();
      },
      ...["B", "C"].map(
        (text): FakeScript =>
          async function* (claude) {
            seen.push(await claude.nextContent());
            yield* reply({ text });
            yield result();
          },
      ),
    ];
    const claude = fakeClaudeQuery(scripts);
    const e = await open(claudeCodeHost({ query: claude.query, deleteSession: async () => {} }));
    const handle = await e.startRun("w", {});
    await asked(e, handle.id);
    await e.answerRun(handle.id, "", [b64(PNG)]);
    expect((await handle.done).error).toBeUndefined();
    // The Step that asked is given it in the tool's result, and the next one with the context it replays.
    expect(given).toEqual([
      { type: "text", text: "The Operator answered with 1 image." },
      { type: "image", data: b64(PNG), mimeType: "image/png" },
    ]);
    for (const { options } of claude.sessions) {
      expect(options.persistSession).toBe(false);
      expect(options.resume).toBeUndefined();
    }
    expect(seen[0]).toContainEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: b64(PNG) },
    });
    expect(seen[1].map((b) => b.type)).not.toContain("image");
  });

  it("and are let go when the paused Run is cancelled", async () => {
    const { engine, id } = await start(APPROVED, [ask, { text: "A" }]);
    await asked(engine, id);
    await engine.answerRun(id, "", [b64(PNG)]);
    await paused(engine, id);
    const [image] = (await engine.getRun(id))!.questions[0].images!;
    expect(engine.answerImage(id, image.id)).toBeDefined();
    await engine.idle();
    await engine.cancelRun(id);
    expect(engine.answerImage(id, image.id)).toBeUndefined();
  });
});

describe("an image that can't be given", () => {
  it.each([
    ["is of another kind, whatever it is called", [Buffer.from("<svg/>")], /PNG, JPEG, GIF or WebP/],
    ["is too large", [Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])], /larger than 5 MB/],
    ["is one too many", [PNG, PNG, PNG, PNG, PNG, PNG], /at most 5 images/],
  ])("is refused when it %s, and the question goes on waiting", async (_, images, why) => {
    const { engine, host, id, done } = await start(ONE, [ask, { text: "ok" }]);
    await asked(engine, id);
    await expect(engine.answerRun(id, "x", images.map(b64))).rejects.toMatchObject({
      code: "invalid-image",
      message: expect.stringMatching(why),
    });
    await engine.answerRun(id, "In words");
    await done;
    expect(host.sessions[0].results).toEqual([{ text: "In words" }]);
  });

  it("is refused on a Provider that can't be given images, and the question says why", async () => {
    const { engine, id, done } = await start(ONE, [ask, { text: "ok" }], { seesImages: false });
    await asked(engine, id);
    expect((await engine.getRun(id))!.events).toContainEqual(
      expect.objectContaining({ type: "question-asked", noImages: "not available on this Provider yet" }),
    );
    await expect(engine.answerRun(id, "x", [b64(PNG)])).rejects.toMatchObject({ code: "invalid-image" });
    await engine.answerRun(id, "x");
    expect((await done).status).toBe("succeeded");
  });
});

describe("an image the Provider refuses", () => {
  const leftOut = (events: RunEvent[]) => events.filter((e) => e.type === "image-left-out");

  it("is left out: the Step goes on with the Answer's text and a note, and its Turn counts once", async () => {
    const { engine, host, id, done } = await start(ONE, [
      ask,
      { refusesImage: "counted" },
      { text: "In words, then." },
    ]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(record.events).toContainEqual({
      type: "step-output",
      step: "a",
      output: "In words, then.",
      at: expect.any(String),
    });
    expect(leftOut(record.events)).toEqual([{ type: "image-left-out", step: "a", why: "the Provider refused it" }]);
    expect(record.events.filter((e) => e.type === "turn").map((e) => e.turn)).toEqual([1, 2]);
    // What the Step was asked, asked and was told is all there, but for the image.
    const again = host.sessions[1];
    const told = again.request.priorMessages!.find((m) => m.role === "tool")!;
    expect(told.text).toBe("Like this\n[1 image left out: the Provider refused it]");
    expect(JSON.stringify([again.request.priorMessages, again.delivered])).not.toContain(b64(PNG));
    expect(again.sent[0]).toEqual([expect.stringMatching(/image.*left out/)]);
  });

  it("is left out of what a retried Step is told, which it is still asked to do", async () => {
    const { engine, host, id, done } = await start(FIELDS, [
      ask,
      { calls: [{ name: "extract", args: { title: 42 } }] },
      { refusesImage: "uncounted" },
      { calls: [{ name: "extract", args: { title: "ok" } }] },
    ]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions[2].request.priorMessages).toBeUndefined();
    const sent = host.sessions[2].sent[0].join("\n");
    expect(sent).toContain("[1 image left out: the Provider refused it]");
    expect(sent).toContain("did not match the Output this Step declares");
    expect(record.events.filter((e) => e.type === "turn").map((e) => e.turn)).toEqual([1, 2, 1]);
  });

  it("is left out once more when the next Answer's image is refused too, and all of it is in the shared context", async () => {
    const { engine, host, id, done } = await start(CHAIN, [
      ask,
      { refusesImage: "counted" },
      ask,
      { refusesImage: "counted" },
      { text: "A" },
      { text: "B" },
      { text: "C" },
    ]);
    await asked(engine, id);
    await engine.answerRun(id, "First", [b64(PNG)]);
    await asked(engine, id, 2);
    await engine.answerRun(id, "Second", [b64(GIF)]);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(leftOut(record.events)).toHaveLength(2);
    const inherited = host.sessions[3].request.priorMessages!;
    expect(inherited.map((m) => m.text).join("\n")).toMatch(
      /First\n\[1 image left out[^]*Second\n\[1 image left out[^]*A$/,
    );
    expect(inherited.flatMap((m) => m.images ?? [])).toEqual([]);
  });

  it("is said once when the Provider's own runtime leaves it out, at each Turn", async () => {
    const { engine, host, id, done } = await start(ONE, [
      ask,
      { refusesImage: "handled", calls: [{ name: "nope" }] },
      { refusesImage: "handled", text: "Done." },
    ]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions).toHaveLength(1);
    expect(leftOut(record.events)).toHaveLength(1);
  });

  it("leaves nothing of the image in the record", async () => {
    const { engine, id, done } = await start(ONE, [ask, { refusesImage: "counted" }, { text: "ok" }]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    await done;
    expect(filesHolding(ws.dir, PNG)).toEqual([]);
  });

  it("is not blamed for any other error, which fails the Run as it is", async () => {
    const { engine, host, id, done } = await start(ONE, [ask, { fails: new Error("500 upstream broke") }]);
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.status).toBe("failed");
    expect(record.error).toContain("500 upstream broke");
    expect(host.sessions).toHaveLength(1);
    expect(leftOut(record.events)).toEqual([]);
  });

  it("is not looked for when none was given: the error is the Provider's own", async () => {
    const { engine, host, id, done } = await start(ONE, [ask, { refusesImage: "counted" }]);
    await asked(engine, id);
    await engine.answerRun(id, "In words");
    const record = await done;
    expect(record.status).toBe("failed");
    expect(record.error).toContain("400 Could not process image");
    expect(host.sessions).toHaveLength(1);
  });
});

describe("a Context Bound that goes on to another model", () => {
  it("gives it the text alone when that model is known not to see images, and says so", async () => {
    const yaml = CHAIN.replace("instruction: Inside., model: { provider: claude-code, name: m }", (m) =>
      m.replace("name: m", "name: blind"),
    );
    const { engine, host, id, done } = await start(yaml, [ask, { text: "A" }, { text: "B" }, { text: "C" }], {
      blind: ["blind"],
    });
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.status).toBe("succeeded");
    const told = host.sessions[1].request.priorMessages!.find((m) => m.role === "tool");
    expect(told).toEqual(expect.objectContaining({ text: "Like this\n[1 image left out: blind can't see images]" }));
    expect(told).not.toHaveProperty("images");
    expect(record.events).toContainEqual({ type: "image-left-out", step: "b", why: "blind can't see images" });
  });

  it("goes on with the text alone when that model refuses the image", async () => {
    const { engine, host, id, done } = await start(
      CHAIN.replace(
        "Inside., model: { provider: claude-code, name: m }",
        "Inside., model: { provider: claude-code, name: other }",
      ),
      [ask, { text: "A" }, { refusesImage: "counted" }, { text: "B" }, { text: "C" }],
    );
    await asked(engine, id);
    await engine.answerRun(id, "Like this", [b64(PNG)]);
    const record = await done;
    expect(record.status).toBe("succeeded");
    expect(record.events).toContainEqual({ type: "image-left-out", step: "b", why: "the Provider refused it" });
    // The Step's instruction is asked again, not told as history.
    expect(host.sessions[2].sent[0].join("\n")).toContain("Inside.");
    expect(host.sessions[2].request.model).toBe("other");
  });
});
