import type { GuideMessage } from "../../engine/index.js";

/** The one conversation with the Guide, held in the browser only: a reload ends it. */
export interface Conversation {
  /** Tells this conversation from the ones before it, so a late answer is not added to another. */
  id: number;
  /** The Workflow last open during it. A different one starts a new conversation. */
  workflowId: string | null;
  /** That Workflow has been deleted since, so another one under its id is a different Workflow. */
  deleted: boolean;
  messages: GuideMessage[];
  /** A question is being answered. What has been written of the answer so far is the last message. */
  pending: boolean;
  /** Why the last question got no answer, or not all of one. */
  error: string | null;
}

/** The messages without a last answer, so that they end on the question it answers. */
export const withoutAnswer = (messages: GuideMessage[]) =>
  messages.at(-1)?.role === "guide" ? messages.slice(0, -1) : messages;

export const newConversation: Conversation = {
  id: 0,
  workflowId: null,
  deleted: false,
  messages: [],
  pending: false,
  error: null,
};

export type ConversationEvent =
  /** The Workflow open in the editor; null when none is. The editor only closes one by deleting it. */
  | { type: "workflow"; workflowId: string | null }
  | { type: "asked"; text: string }
  /** The question that failed is sent again. */
  | { type: "retried" }
  /** The Designer stopped the answer. */
  | { type: "stopped" }
  /** A piece of the answer has been written. */
  | { type: "delta"; conversation: number; delta: string }
  | { type: "answered"; conversation: number; reply: string }
  | { type: "failed"; conversation: number; message: string };

export function reduceConversation(state: Conversation, event: ConversationEvent): Conversation {
  switch (event.type) {
    case "workflow": {
      const { workflowId } = event;
      if (workflowId === null) return state.workflowId === null || state.deleted ? state : { ...state, deleted: true };
      if (workflowId === state.workflowId && !state.deleted) return state;
      return state.workflowId === null
        ? { ...state, workflowId }
        : { ...newConversation, id: state.id + 1, workflowId };
    }
    case "asked":
      if (state.pending) return state;
      return {
        ...state,
        messages: [...state.messages, { role: "designer", text: event.text }],
        pending: true,
        error: null,
      };
    case "retried":
      return state.error === null
        ? state
        : { ...state, messages: withoutAnswer(state.messages), pending: true, error: null };
    case "stopped":
      return { ...state, pending: false };
    case "delta": {
      if (event.conversation !== state.id || !state.pending) return state;
      const written = state.messages.at(-1)?.role === "guide" ? state.messages.at(-1)!.text : "";
      const text = written + event.delta;
      // A blank answer is not started: the server refuses a conversation with an empty message in it.
      if (!text.trim()) return state;
      return { ...state, messages: [...withoutAnswer(state.messages), { role: "guide", text }] };
    }
    case "answered":
      if (event.conversation !== state.id) return state;
      return {
        ...state,
        messages: [...withoutAnswer(state.messages), { role: "guide", text: event.reply }],
        pending: false,
      };
    case "failed":
      if (event.conversation !== state.id) return state;
      return { ...state, pending: false, error: event.message };
  }
}

export const GUIDE_CHOICE = "telemachus.guide.model";
export const RETROSPECTIVE_CHOICE = "telemachus.retrospective.model";

/**
 * The name of the Model Profile this browser picked for the Guide, or for Retrospectives; empty until someone picks. It
 * is never written to a Workflow or the Workspace.
 */
export function readChoice(storage: Pick<Storage, "getItem">, key = GUIDE_CHOICE): string {
  try {
    const held: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return typeof held === "string" ? held : "";
  } catch {
    return "";
  }
}

export function writeChoice(storage: Pick<Storage, "setItem">, profile: string, key = GUIDE_CHOICE): void {
  try {
    storage.setItem(key, JSON.stringify(profile));
  } catch {
    // Storage is blocked or full: the choice lasts until the page is reloaded.
  }
}

// Reaching for localStorage can itself throw, so it is only done inside the calls that catch.
export const browser = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

/** Whether `text` can be sent to the Guide, answering through the Model Profile `profile` (empty when none can). */
export const canSend = (profile: string, text: string, pending: boolean) =>
  !pending && profile !== "" && text.trim() !== "";
