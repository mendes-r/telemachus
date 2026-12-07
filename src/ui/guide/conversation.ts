import type { GuideMessage } from "../../engine/index.js";
import { PROVIDERS } from "../../engine/workflow-schema.js";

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

/** The Provider and model picked for the Guide; both empty until the Designer picks. */
export interface ModelChoice {
  provider: string;
  name: string;
}

const NO_CHOICE: ModelChoice = { provider: "", name: "" };
const CHOICE_KEY = "telemachus.guide.model";

/** The choice this browser remembers. It is never written to a Workflow or the Workspace. */
export function readChoice(storage: Pick<Storage, "getItem">): ModelChoice {
  try {
    const { provider, name } = JSON.parse(storage.getItem(CHOICE_KEY) ?? "null") ?? NO_CHOICE;
    const supported = (PROVIDERS as readonly string[]).includes(provider);
    return supported && typeof name === "string" ? { provider, name } : NO_CHOICE;
  } catch {
    return NO_CHOICE;
  }
}

export function writeChoice(storage: Pick<Storage, "setItem">, choice: ModelChoice): void {
  try {
    storage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {
    // Storage is blocked or full: the choice lasts until the page is reloaded.
  }
}

/** Whether both a Provider and a model have been picked. */
export const hasModel = (choice: ModelChoice) => choice.provider !== "" && choice.name.trim() !== "";

export const canSend = (choice: ModelChoice, text: string, pending: boolean) =>
  !pending && hasModel(choice) && text.trim() !== "";
