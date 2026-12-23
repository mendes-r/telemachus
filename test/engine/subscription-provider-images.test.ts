import { afterEach, describe, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine, type HostAdapter, type RunEvent } from "../../src/engine/index.js";
import { fakeClaudeQuery, reply as claudeReply, result, type FakeScript } from "../support/fake-claude-query.js";
import { fakeCopilot, reply, type Script } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { PNG } from "../support/images.js";

let ws: FixtureWorkspace | undefined;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const image = PNG.toString("base64");
const one = (provider: string) => `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: { provider: ${provider}, name: m } }
`;
const bound = (provider: string) => `name: W
steps:
  - { id: a, instruction: Ask first., questions: true, model: { provider: ${provider}, name: m } }
  - { id: b, instruction: Go on., model: { provider: ${provider}, name: m } }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;

async function asking(yaml: string, hosts: Record<string, HostAdapter>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts,
  });
  const { id, done } = await engine.startRun("w", {});
  const question = async () => (await engine!.getRun(id))!.events.find((e) => e.type === "question-asked");
  await expect.poll(question).toBeDefined();
  return { engine, id, done, question: (await question())! };
}
async function answered(yaml: string, hosts: Record<string, HostAdapter>) {
  const { engine, id, done } = await asking(yaml, hosts);
  await engine.answerRun(id, "Like this", [image]);
  return done;
}

const turns = (events: RunEvent[]) => events.filter((e) => e.type === "turn").map((e) => e.turn);
const leftOut = (events: RunEvent[]) => events.filter((e) => e.type === "image-left-out");
const LEFT_OUT = [{ type: "image-left-out", step: "a", why: "the Provider refused it" }];

describe("Copilot", () => {
  const host = (copilot: ReturnType<typeof fakeCopilot>) =>
    createCopilotHost({ createClient: copilot.createClient, ghToken: async () => "gho_test" });
  const asks: Script = async ({ emit, call }) => {
    emit("assistant.turn_start", { turnId: "0" });
    emit("assistant.message", {
      content: "",
      messageId: "m0",
      toolRequests: [{ toolCallId: "c0", name: "ask_operator", arguments: { question: "How does it look?" } }],
    });
    await call("ask_operator", { question: "How does it look?" });
  };
  /** A session that asks, and then does `next` with the answer. */
  const asksThen =
    (next: Script): Script =>
    async (run) => {
      await asks(run);
      await next(run);
    };
  const fails =
    (data: Record<string, unknown>): Script =>
    ({ emit }) => {
      emit("assistant.turn_start", { turnId: "1" });
      emit("session.error", data);
    };

  it("is given an Answer's images in the tool's result", async () => {
    const copilot = fakeCopilot([asksThen(reply("Seen."))]);
    expect((await answered(one("copilot"), { copilot: host(copilot) })).status).toBe("succeeded");
    expect(copilot.sessions[0].results[0]).toEqual({
      textResultForLlm: "Like this",
      resultType: "success",
      binaryResultsForLlm: [{ type: "image", data: image, mimeType: "image/png" }],
    });
  });

  it("resumes the session that holds them in a later Step of the Context Bound, whose files are in memory", async () => {
    const copilot = fakeCopilot([asksThen(reply("Seen.")), reply("Too.")]);
    expect((await answered(bound("copilot"), { copilot: host(copilot) })).status).toBe("succeeded");
    expect(copilot.resumed).toEqual(["s1"]);
    // The session has the context already, the image included, so neither is sent again.
    expect(copilot.sessions[1].prompts[0]).not.toContain("Earlier context");
    expect(copilot.sessions[1].attachments[0]).toBeUndefined();
    // Nothing is left of it once the bound is done.
    expect([...new Set(copilot.deleted)]).toEqual(["s1"]);
    const files = copilot.sessions[1].config.createSessionFsProvider({ sessionId: "s1" });
    await expect(files.readFile("/session-state/events.jsonl")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("is given them again with the context when the session can't be resumed", async () => {
    const copilot = fakeCopilot([asksThen(reply("Seen.")), reply("Too.")], { resumeFails: true });
    expect((await answered(bound("copilot"), { copilot: host(copilot) })).status).toBe("succeeded");
    expect(copilot.sessions[1].prompts[0]).toContain("[image 1 of those that follow this context]");
    expect(copilot.sessions[1].attachments[0]).toEqual([{ type: "blob", data: image, mimeType: "image/png" }]);
  });

  const REFUSED_IMAGE = { errorType: "query", statusCode: 400, message: "400 Could not process image" };
  it.each<[string, Script, number[]]>([
    ["as a Turn", fails(REFUSED_IMAGE), [1]],
    ["before its Turn starts", ({ emit }) => emit("session.error", REFUSED_IMAGE), [1]],
  ])(
    "leaves the session it resumed when an image in it is refused %s, and goes on with the text alone",
    async (_, refuses, counted) => {
      const copilot = fakeCopilot([asksThen(reply("Seen.")), refuses, reply("In words.")]);
      const record = await answered(bound("copilot"), { copilot: host(copilot) });
      expect(record.error).toBeUndefined();
      expect(record.outputs.b).toBe("In words.");
      expect(copilot.resumed).toEqual(["s1"]);
      expect(leftOut(record.events)).toEqual([{ ...LEFT_OUT[0], step: "b" }]);
      expect(turns(record.events.slice(record.events.findIndex((e) => e.type === "step-output")))).toEqual(counted);
      // One new session, which is told the context without the image and is still asked to do the Step.
      expect(copilot.sessions).toHaveLength(3);
      expect(copilot.sessions[2].prompts[0]).toContain("Like this\n[1 image left out: the Provider refused it]");
      expect(copilot.sessions[2].prompts[0]).toContain("Go on.");
      expect(copilot.sessions[2].attachments[0]).toBeUndefined();
      expect(copilot.deleted).toEqual(expect.arrayContaining(["s1", "s3"]));
    },
  );

  it("hands on the session it went on in without a refused image, not the one that holds it", async () => {
    const copilot = fakeCopilot([asksThen(fails(REFUSED_IMAGE)), reply("In words."), reply("Too.")]);
    const record = await answered(bound("copilot"), { copilot: host(copilot) });
    expect(record.status).toBe("succeeded");
    expect(copilot.resumed).toEqual(["s2"]);
    expect(copilot.deleted).toContain("s1");
    expect(leftOut(record.events)).toEqual(LEFT_OUT);
  });

  it("says so again when its runtime leaves an image of the session it resumed out", async () => {
    const recovers: Script = ({ emit }) => {
      emit("assistant.turn_start", { turnId: "1" });
      emit("session.warning", { warningType: "image_error", message: "Retrying without images" });
      emit("assistant.message", { content: "In words.", messageId: "m1" });
      emit("session.idle");
    };
    const copilot = fakeCopilot([asksThen(recovers), recovers]);
    const record = await answered(bound("copilot"), { copilot: host(copilot) });
    expect(record.status).toBe("succeeded");
    expect(copilot.resumed).toEqual(["s1"]);
    expect(leftOut(record.events)).toEqual([LEFT_OUT[0], { ...LEFT_OUT[0], step: "b" }]);
  });

  it("doesn't resume a session that holds one once its model turns out not to see", async () => {
    const copilot = fakeCopilot([
      asksThen(async (run) => {
        // What the model can do couldn't be had when the question was asked.
        copilot.modelsFail = false;
        await reply("Seen.")(run);
      }),
      reply("In words."),
    ]);
    copilot.modelsFail = true;
    copilot.models = [
      { id: "m", name: "GPT Blind", capabilities: { supports: { vision: false, reasoningEffort: false } } },
    ];
    const record = await answered(bound("copilot"), { copilot: host(copilot) });
    expect(record.status).toBe("succeeded");
    expect(copilot.resumed).toEqual([]);
    expect(copilot.sessions[1].prompts[0]).toContain("Like this\n[1 image left out: GPT Blind can't see images]");
    expect(copilot.sessions[1].attachments[0]).toBeUndefined();
    expect(copilot.deleted).toContain("s1");
  });

  it("keeps the files of its sessions in memory, for as long as the session is wanted", async () => {
    const chain = bound("copilot").replace("questions: true, ", "");
    const copilot = fakeCopilot([reply("A."), reply("B.")]);
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": chain });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { copilot: host(copilot) },
    });
    expect((await (await engine.startRun("w", {})).done).status).toBe("succeeded");
    expect(copilot.options[0].sessionFs).toMatchObject({ sessionStatePath: "/session-state" });
    expect(copilot.resumed).toEqual(["s1"]);
    // The session that was resumed found what the first Step's left; once it is over, that is gone.
    expect(copilot.sessions.map((s) => s.foundFiles)).toEqual([[], ["events.jsonl"]]);
    const files = copilot.sessions[1].config.createSessionFsProvider({ sessionId: "s1" });
    await expect(files.readFile("/session-state/events.jsonl")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each([
    [{ vision: false, reasoningEffort: false }, "GPT Blind can't see images"],
    [{ vision: true, reasoningEffort: false }, undefined],
  ])("says before a question is answered whether its model can see: %o", async (supports, why) => {
    const copilot = fakeCopilot([asksThen(reply("Read."))]);
    copilot.models = [{ id: "m", name: "GPT Blind", capabilities: { supports } }];
    const { engine, id, done, question } = await asking(one("copilot"), { copilot: host(copilot) });
    expect(question).toEqual(expect.objectContaining({ type: "question-asked" }));
    expect("noImages" in question ? question.noImages : undefined).toBe(why);
    if (why) await expect(engine.answerRun(id, "x", [image])).rejects.toMatchObject({ code: "invalid-image" });
    await engine.answerRun(id, "In words");
    expect((await done).status).toBe("succeeded");
  });

  it("is tried when the models can't be listed", async () => {
    const copilot = fakeCopilot([asksThen(reply("Seen."))]);
    copilot.modelsFail = true;
    expect((await answered(one("copilot"), { copilot: host(copilot) })).status).toBe("succeeded");
    expect(copilot.sessions[0].results[0]).toHaveProperty("binaryResultsForLlm");
  });

  it("goes on by itself when its runtime makes a refused call again without the image, and the feed is told", async () => {
    const copilot = fakeCopilot([
      asksThen(({ emit }) => {
        emit("assistant.turn_start", { turnId: "1" });
        emit("session.warning", { warningType: "image_error", message: "Retrying without images" });
        emit("assistant.message", { content: "In words.", messageId: "m1" });
        emit("session.idle");
      }),
    ]);
    const record = await answered(one("copilot"), { copilot: host(copilot) });
    expect(record.status).toBe("succeeded");
    expect(copilot.sessions).toHaveLength(1);
    expect(leftOut(record.events)).toEqual(LEFT_OUT);
    expect(turns(record.events)).toEqual([1, 2]);
  });

  it("goes on in a new session without the image when the refusal ends the first", async () => {
    const copilot = fakeCopilot([
      asksThen(
        fails({ errorType: "query", statusCode: 400, message: "400 You uploaded an unsupported image. Try another." }),
      ),
      reply("In words."),
    ]);
    const record = await answered(one("copilot"), { copilot: host(copilot) });
    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(leftOut(record.events)).toEqual(LEFT_OUT);
    expect(turns(record.events)).toEqual([1, 2]);
    expect(copilot.sessions[1].prompts[0]).toContain("Like this\n[1 image left out: the Provider refused it]");
    expect(copilot.sessions[1].attachments[0]).toBeUndefined();
    expect(copilot.deleted).toEqual(["s1", "s2"]);
  });

  it("goes on without the images when the request is too large, rather than have its context summarised", async () => {
    const copilot = fakeCopilot([
      asksThen(({ emit }) => {
        emit("assistant.turn_start", { turnId: "1" });
        emit("model.call_failure", { statusCode: 413, requestFingerprint: { imagePartCount: 1 } });
        emit("session.compaction_complete", { success: true });
      }),
      reply("In words."),
    ]);
    const record = await answered(one("copilot"), { copilot: host(copilot) });
    expect(record.status).toBe("succeeded");
    expect(copilot.sessions[0].aborts).toBe(1);
    expect(leftOut(record.events)).toEqual(LEFT_OUT);
    expect(record.events.map((e) => e.type)).not.toContain("compacted");
    expect(turns(record.events)).toEqual([1, 2]);
  });

  it.each([
    ["an outage", { errorType: "query", statusCode: 500, message: "500 image service unavailable" }],
    [
      "a bad request about something else",
      { errorType: "query", statusCode: 400, message: "400 Invalid schema for function get_image" },
    ],
  ])("fails the Run with %s as it is", async (_, error) => {
    const copilot = fakeCopilot([asksThen(fails(error)), reply("never")]);
    const record = await answered(one("copilot"), { copilot: host(copilot) });
    expect(record.status).toBe("failed");
    expect(record.error).toContain(error.message);
    expect(copilot.sessions).toHaveLength(1);
    expect(leftOut(record.events)).toEqual([]);
  });

  it("pauses at a limit whose text mentions images", async () => {
    const copilot = fakeCopilot([
      asksThen(fails({ errorType: "rate_limit", statusCode: 429, message: "too many images this week" })),
    ]);
    expect((await answered(one("copilot"), { copilot: host(copilot) })).status).toBe("paused");
  });
});

describe("Claude Code", () => {
  /** What Claude Code says in place of a reply when a call failed: a message of its own, under an id of its own. */
  const said = (text: string, more: object) => ({
    type: "assistant",
    message: { id: `synthetic-${text}`, model: "<synthetic>", content: [{ type: "text", text }] },
    parent_tool_use_id: null,
    is_api_error_message: true,
    ...more,
  });
  const asksThen = (rest: () => Iterable<unknown>): FakeScript =>
    async function* (claude) {
      await claude.nextContent();
      yield* claudeReply({ toolUses: [{ name: "mcp__tm__ask_operator", input: { question: "Q" } }] });
      await claude.call("ask_operator", { question: "Q" });
      yield* rest();
    };
  const run = async (scripts: FakeScript[]) => {
    const claude = fakeClaudeQuery(scripts);
    const record = await answered(one("claude-code"), { "claude-code": claudeCodeHost({ query: claude.query }) });
    return { claude, record };
  };

  it("goes on by itself when it makes a refused call again without the image, and the feed is told", async () => {
    const { claude, record } = await run([
      asksThen(function* () {
        yield said("API Error: an image in the conversation could not be processed and was removed.", {
          error: "invalid_request",
          api_error: "media_removed",
          api_error_params: { media: "image", media_reason: "unprocessable" },
        });
        yield* claudeReply({ text: "In words." });
        yield result();
      }),
    ]);
    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(record.events).toContainEqual({
      type: "step-output",
      step: "a",
      output: "In words.",
      at: expect.any(String),
    });
    expect(claude.sessions).toHaveLength(1);
    expect(leftOut(record.events)).toEqual(LEFT_OUT);
    expect(turns(record.events)).toEqual([1, 2]);
  });

  it.each([
    [
      "the request was too large",
      { error: "invalid_request", api_error: "request_too_large", api_error_status: 413 },
      "Request too large (max 32MB).",
      "image_error",
    ],
    [
      "the model can't see",
      { error: "unknown", api_error_status: 400 },
      "API Error: 400 this model does not support images",
      "api_error",
    ],
  ])("goes on in a new session without the image when %s", async (_, error, text, terminal_reason) => {
    const sent: any[][] = [];
    const { claude, record } = await run([
      asksThen(function* () {
        yield said(text, error);
        yield result({}, { is_error: true, result: text, terminal_reason });
      }),
      async function* (c) {
        sent.push(await c.nextContent());
        yield* claudeReply({ text: "In words." });
        yield result();
      },
    ]);
    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(claude.sessions).toHaveLength(2);
    expect(leftOut(record.events)).toEqual(LEFT_OUT);
    expect(turns(record.events)).toEqual([1, 2]);
    expect(sent[0].map((b) => b.type)).not.toContain("image");
    expect(sent[0][0].text).toContain("Like this\n[1 image left out: the Provider refused it]");
  });

  it("fails the Run with any other error as it is", async () => {
    const text = "API Error: 400 tools.0.input_schema: bad image";
    const { claude, record } = await run([
      asksThen(function* () {
        yield said(text, { error: "unknown", api_error_status: 400 });
        yield result({}, { is_error: true, result: text, terminal_reason: "api_error" });
      }),
    ]);
    expect(record.status).toBe("failed");
    expect(record.error).toContain(text);
    expect(claude.sessions).toHaveLength(1);
    expect(leftOut(record.events)).toEqual([]);
  });
});
