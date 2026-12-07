import { useReducer, useState } from "react";
import type { GuideMessage } from "../../engine/index.js";
import { api, errorMessage } from "../api.js";
import {
  canSend,
  newConversation,
  readChoice,
  reduceConversation,
  writeChoice,
  type ModelChoice,
} from "./conversation.js";
import { openWorkflow, type EditorDocument } from "./open-workflow.js";

// Reaching for localStorage can itself throw, so it is only done inside the calls that catch.
const browser = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

/**
 * The conversation with the Guide and the model it runs on. Held by the app, not the panel, so closing the band or
 * visiting Run mode keeps it; `doc` is what is open in the editor, sent as it is then with each question.
 */
export function useGuide(doc: EditorDocument) {
  const workflowId = doc.id;
  const [conversation, dispatch] = useReducer(reduceConversation, newConversation);
  // During render, so a newly opened Workflow is never shown beside the old conversation.
  if (workflowId !== null && workflowId !== conversation.workflowId) dispatch({ type: "workflow", workflowId });
  const [choice, setChoice] = useState(() => readChoice(browser));
  /** What is being typed, kept while the band is closed. */
  const [text, setText] = useState("");

  async function send(id: number, messages: GuideMessage[]) {
    try {
      const { reply } = await api.guide.ask({ model: choice, messages, workflow: openWorkflow(doc) });
      dispatch({ type: "answered", conversation: id, reply });
    } catch (e) {
      dispatch({ type: "failed", conversation: id, message: errorMessage(e) });
    }
  }

  return {
    ...conversation,
    choice,
    choose(next: ModelChoice) {
      setChoice(next);
      writeChoice(browser, next);
    },
    text,
    setText,
    canSend: canSend(choice, text, conversation.pending),
    ask() {
      if (!canSend(choice, text, conversation.pending)) return;
      const asked = text.trim();
      dispatch({ type: "asked", text: asked });
      setText("");
      void send(conversation.id, [...conversation.messages, { role: "designer", text: asked }]);
    },
    retry() {
      dispatch({ type: "retried" });
      void send(conversation.id, conversation.messages);
    },
  };
}
