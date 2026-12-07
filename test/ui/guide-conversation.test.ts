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

  it("is kept while the first Workflow is opened or created, and when the open one is deleted or reopened", () => {
    const state = after(
      asked("How?"),
      answered("So."),
      opened("first"),
      opened("first"),
      opened(null),
      opened("first"),
    );
    expect(state.messages).toHaveLength(2);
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
