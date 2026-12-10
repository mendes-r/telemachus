import { useEffect, useReducer, useRef, useState } from "react";
import type { GuideMessage } from "../../engine/index.js";
import { sameName } from "../../engine/model-profile.js";
import { api, errorMessage } from "../api.js";
import { guideProfile } from "../model-profile-options.js";
import { useModelProfiles } from "../use-live-data.js";
import {
  canSend,
  newConversation,
  readChoice,
  reduceConversation,
  withoutAnswer,
  writeChoice,
} from "./conversation.js";
import { openWorkflow, type EditorDocument } from "./open-workflow.js";

// Reaching for localStorage can itself throw, so it is only done inside the calls that catch.
const browser = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

/**
 * The conversation with the Guide and the Model Profile it answers through. Held by the app, not the panel, so hiding the panel or
 * visiting Run mode keeps it; `doc` is what is open in the editor, sent as it is then with each question.
 */
export function useGuide(doc: EditorDocument) {
  const [conversation, dispatch] = useReducer(reduceConversation, newConversation);
  // During render, so a newly opened Workflow is never shown beside the old conversation. Only when it changes
  // something, or rendering would never end.
  const open = { type: "workflow", workflowId: doc.id } as const;
  if (reduceConversation(conversation, open) !== conversation) dispatch(open);
  const [picked, setPicked] = useState(() => readChoice(browser));
  const choice = guideProfile(useModelProfiles(), picked);
  const choose = (next: string) => {
    setPicked(next);
    writeChoice(browser, next);
  };
  /** What is being typed, kept while the panel is hidden. */
  const [text, setText] = useState("");

  /** Ends the request for the latest answer, and with it the model call. A reload ends it by itself. */
  const answering = useRef<AbortController | null>(null);
  // Leaving the conversation ends its model call too, not only its display.
  useEffect(() => () => answering.current?.abort(), [conversation.id]);

  async function send(id: number, messages: GuideMessage[]) {
    const request = new AbortController();
    answering.current = request;
    const { signal } = request;
    try {
      const onText = (delta: string) => {
        if (!signal.aborted) dispatch({ type: "delta", conversation: id, delta });
      };
      const question = { model: choice, messages, workflow: openWorkflow(doc) };
      const { reply } = await api.guide.ask(question, { onText, signal });
      if (!signal.aborted) dispatch({ type: "answered", conversation: id, reply });
    } catch (e) {
      if (!signal.aborted) dispatch({ type: "failed", conversation: id, message: errorMessage(e) });
    }
  }

  return {
    ...conversation,
    choice,
    choose,
    renameModelProfile(from: string, to: string) {
      if (sameName(picked, from)) choose(to);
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
      void send(conversation.id, withoutAnswer(conversation.messages));
    },
    stop() {
      answering.current?.abort();
      dispatch({ type: "stopped" });
    },
  };
}
