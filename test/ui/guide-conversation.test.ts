import { describe, expect, it } from "vitest";
import {
  canSend,
  newConversation,
  readChoice,
  reduceConversation,
  writeChoice,
  type ConversationEvent,
} from "../../src/ui/guide/conversation.js";

const after = (...events: ConversationEvent[]) => events.reduce(reduceConversation, newConversation);
const opened = (workflowId: string | null): ConversationEvent => ({ type: "workflow", workflowId });
const asked = (text: string): ConversationEvent => ({ type: "asked", text });
const answered = (reply: string, conversation = 0): ConversationEvent => ({ type: "answered", conversation, reply });

describe("a conversation with the Guide", () => {
  it("collects questions and answers, and takes no second question while one is being answered", () => {
    const waiting = after(asked("How?"), asked("Too soon?"));
    expect(waiting).toMatchObject({ messages: [{ role: "designer", text: "How?" }], pending: true });
    expect(reduceConversation(waiting, answered("So."))).toMatchObject({
      messages: [
        { role: "designer", text: "How?" },
        { role: "guide", text: "So." },
      ],
      pending: false,
    });
  });

  it("keeps the question after a failure, with the reason, so it can be tried again", () => {
    const failed = after(asked("How?"), { type: "failed", conversation: 0, message: "Not signed in." });
    expect(failed).toMatchObject({ pending: false, error: "Not signed in." });
    expect(failed.messages).toEqual([{ role: "designer", text: "How?" }]);
    expect(reduceConversation(failed, { type: "retried" })).toMatchObject({
      messages: [{ role: "designer", text: "How?" }],
      pending: true,
      error: null,
    });
  });

  const wrote = (delta: string, conversation = 0): ConversationEvent => ({ type: "delta", conversation, delta });
  const stopped: ConversationEvent = { type: "stopped" };

  it("shows an answer as it is written, then as the model gave it", () => {
    const writing = after(asked("How?"), wrote("\n"), wrote("Press "), wrote("Save"));
    expect(writing).toMatchObject({ messages: [{ text: "How?" }, { role: "guide", text: "Press Save" }] });
    expect(writing.pending).toBe(true);
    const done = reduceConversation(writing, answered("Press Save."));
    expect(done.messages).toEqual([
      { role: "designer", text: "How?" },
      { role: "guide", text: "Press Save." },
    ]);
    expect(done.pending).toBe(false);
  });

  it("keeps what had arrived when the answer is stopped, and takes another question", () => {
    const state = after(asked("How?"), wrote("Press "), stopped, asked("Where?"));
    expect(state).toMatchObject({ pending: true, error: null });
    expect(state.messages.map((m) => m.text)).toEqual(["How?", "Press ", "Where?"]);
    expect(after(asked("How?"), stopped, asked("Where?")).messages.map((m) => m.text)).toEqual(["How?", "Where?"]);
  });

  it("keeps a half-written answer after a failure, and replaces it when tried again", () => {
    const failed = after(asked("How?"), wrote("Press "), { type: "failed", conversation: 0, message: "Overloaded." });
    expect(failed.messages.map((m) => m.text)).toEqual(["How?", "Press "]);
    const again = reduceConversation(failed, { type: "retried" });
    expect(again).toMatchObject({ messages: [{ text: "How?" }], pending: true, error: null });
  });

  it("takes no more text once the answer is over or the conversation has been left", () => {
    expect(after(asked("How?"), stopped, wrote("Late.")).messages).toHaveLength(1);
    expect(after(opened("a"), asked("How?"), opened("b"), wrote("Late.")).messages).toEqual([]);
  });

  it("is kept while the first Workflow is opened or created, and when the open one is reopened or deleted", () => {
    const state = after(asked("How?"), answered("So."), opened("first"), opened("first"), opened(null), opened(null));
    expect(state.messages).toHaveLength(2);
  });

  it("starts again when a Workflow is created under the deleted one's id: it is a different Workflow", () => {
    const state = after(opened("a"), asked("How?"), answered("So."), opened(null), opened("a"));
    expect(state).toMatchObject({ id: 1, messages: [] });
    // And is the new one's from then on.
    expect([asked("Now?"), opened("a")].reduce(reduceConversation, state).messages).toHaveLength(1);
  });

  it("starts again when the Designer switches to a different Workflow, even by way of none", () => {
    for (const switched of [[opened("b")], [opened(null), opened("b")]]) {
      const state = after(opened("a"), asked("How?"), answered("So."), ...switched);
      expect(state).toMatchObject({ messages: [], pending: false, error: null });
    }
  });

  it("drops an answer that arrives for a conversation that has been left", () => {
    const state = after(opened("a"), asked("How?"), opened("b"), answered("Late."), {
      type: "failed",
      conversation: 0,
      message: "Late.",
    });
    expect(state).toMatchObject({ messages: [], error: null });
  });
});

describe("the Guide's model", () => {
  const storage = () => {
    const items = new Map<string, string>();
    return {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
    };
  };

  it("has no default, and is remembered once picked", () => {
    const browser = storage();
    expect(readChoice(browser)).toEqual({ provider: "", name: "" });
    writeChoice(browser, { provider: "copilot", name: "gpt" });
    expect(readChoice(browser)).toEqual({ provider: "copilot", name: "gpt" });
  });

  it("is no choice when what the browser holds can't be read", () => {
    for (const held of ["not json", "null", '{"provider":1}', '{"provider":"gone","name":"m"}'])
      expect(readChoice({ getItem: () => held })).toEqual({ provider: "", name: "" });
    const blocked = () => {
      throw new Error("storage is blocked");
    };
    expect(readChoice({ getItem: blocked })).toEqual({ provider: "", name: "" });
    expect(() => writeChoice({ setItem: blocked }, { provider: "ollama", name: "m" })).not.toThrow();
  });

  it("must be a Provider and a model before anything is sent", () => {
    expect(canSend({ provider: "", name: "" }, "How?", false)).toBe(false);
    expect(canSend({ provider: "ollama", name: " " }, "How?", false)).toBe(false);
    expect(canSend({ provider: "ollama", name: "m" }, "  ", false)).toBe(false);
    expect(canSend({ provider: "ollama", name: "m" }, "How?", true)).toBe(false);
    expect(canSend({ provider: "ollama", name: "m" }, "How?", false)).toBe(true);
  });
});
