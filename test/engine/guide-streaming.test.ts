import { afterEach, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine, type EngineOptions, type GuideQuestion } from "../../src/engine/index.js";
import { fakeClaudeQuery } from "../support/fake-claude-query.js";
import { fakeCopilot, reply } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { StreamingChatModel, untilAborted } from "../support/streaming-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

async function open(options: Partial<EngineOptions> = {}) {
  ws = createFixtureWorkspace(GUIDE_PROFILES);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => {
      throw new Error("no model expected");
    },
    ...options,
  });
}

const ask = (provider = "anthropic"): GuideQuestion => ({
  model: provider,
  messages: [{ role: "designer", text: "How do I save?" }],
});

it("hands over the answer's text while the model is still writing it", async () => {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const model = new StreamingChatModel(async function* () {
    yield "Press ";
    await finished;
    yield "Save.";
  });
  await open({ chatModelFactory: () => model });
  const heard: string[] = [];

  const answer = engine.askGuide(ask(), { onText: (delta) => heard.push(delta) });

  await expect.poll(() => heard).toEqual(["Press "]);
  finish();
  expect(await answer).toEqual({ reply: "Press Save." });
  expect(heard).toEqual(["Press ", "Save."]);
});

/** Asks, waits for the first piece of the answer, then stops it. */
async function stopAfterFirstWords(question: GuideQuestion) {
  const stop = new AbortController();
  const heard: string[] = [];
  const answer = engine.askGuide(question, { onText: (delta) => heard.push(delta), signal: stop.signal });
  const stopped = expect(answer).rejects.toMatchObject({ name: "AbortError" });
  await expect.poll(() => heard).toEqual(["Press "]);
  stop.abort();
  await stopped;
}

it("ends the model call of an API Provider when stopped", async () => {
  let call: AbortSignal | undefined;
  const model = new StreamingChatModel(async function* (_messages, signal) {
    call = signal;
    yield "Press ";
    await untilAborted(signal);
  });
  await open({ chatModelFactory: () => model });

  await stopAfterFirstWords(ask());

  expect(call!.aborted).toBe(true);
});

it("ends the Claude Code process when stopped on claude-code", async () => {
  const claude = fakeClaudeQuery([
    async function* (session) {
      await session.nextUser();
      yield {
        type: "stream_event",
        parent_tool_use_id: null,
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Press " } },
      };
      // Still writing for as long as it is let.
      await new Promise(() => {});
    },
  ]);
  await open({ hosts: { "claude-code": claudeCodeHost({ query: claude.query, env: {} }) } });

  await stopAfterFirstWords(ask("claude-code"));

  const [session] = claude.sessions;
  expect(session.options.abortController.signal.aborted).toBe(true);
  expect(session.closed).toBe(true);
});

it("aborts and discards the Copilot session when stopped on copilot", async () => {
  const copilot = fakeCopilot([
    ({ emit }) => {
      emit("assistant.turn_start", { turnId: "t" });
      emit("assistant.message_delta", { deltaContent: "Press ", messageId: "m" });
    },
  ]);
  const host = createCopilotHost({ createClient: copilot.createClient, ghToken: async () => undefined });
  await open({ hosts: { copilot: host } });

  await stopAfterFirstWords(ask("copilot"));

  const [session] = copilot.sessions;
  expect(session.aborts).toBe(1);
  expect(session.disconnected).toBe(true);
  expect(copilot.deleted).toEqual(["s1"]);
});

it("deletes the Copilot session even when it can't be disconnected", async () => {
  const copilot = fakeCopilot([reply("Press Save.")], { disconnectFails: true });
  const host = createCopilotHost({ createClient: copilot.createClient, ghToken: async () => undefined });
  await open({ hosts: { copilot: host } });

  expect(await engine.askGuide(ask("copilot"))).toEqual({ reply: "Press Save." });

  expect(copilot.deleted).toEqual(["s1"]);
});

it("never calls the model for a question stopped before it got there", async () => {
  let calls = 0;
  const model = new StreamingChatModel(async function* () {
    calls++;
    yield "Press ";
  });
  await open({ chatModelFactory: () => model });

  await expect(engine.askGuide(ask(), { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });

  expect(calls).toBe(0);
});
