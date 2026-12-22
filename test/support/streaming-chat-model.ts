import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";

/** Writes one reply piece by piece, reasoning included; `signal` is the one the engine gave the model call. */
export type Writing = (messages: BaseMessage[], signal: AbortSignal) => AsyncIterable<string | { reasoning: string }>;

/** A chat model that streams its reply in the pieces, and at the pace, a test chooses. */
export class StreamingChatModel extends BaseChatModel {
  constructor(public write: Writing) {
    super({});
  }

  _llmType() {
    return "streaming";
  }

  /** It never calls a tool, so what it is offered makes no difference. */
  bindTools() {
    return this;
  }

  async _generate(): Promise<ChatResult> {
    throw new Error("StreamingChatModel only streams");
  }

  async *_streamResponseChunks(messages: BaseMessage[], options: this["ParsedCallOptions"]) {
    for await (const piece of this.write(messages, options.signal!)) {
      const text = typeof piece === "string" ? piece : "";
      const message = new AIMessageChunk({
        content: text,
        ...(typeof piece === "string" ? {} : { additional_kwargs: { reasoning_content: piece.reasoning } }),
      });
      yield new ChatGenerationChunk({ text, message });
    }
  }
}

/** Resolves when `signal` aborts: a model that is still writing when it is told to stop. */
export const untilAborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
