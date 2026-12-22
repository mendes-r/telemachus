import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import type { AIMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";

export type ScriptItem = AIMessage | ((messages: BaseMessage[]) => AIMessage | Promise<AIMessage>);

/**
 * A chat model that replays a script. Records every call (messages seen and
 * tool names bound) so tests can assert what the engine offered the model.
 */
export class ScriptedChatModel extends BaseChatModel {
  calls: { messages: BaseMessage[]; tools: string[]; bound?: unknown[] }[] = [];
  boundTools: { name: string }[] = [];

  constructor(public script: ScriptItem[]) {
    super({});
  }

  _llmType() {
    return "scripted";
  }

  bindTools(tools: { name: string }[]) {
    const copy = Object.create(this) as this;
    copy.boundTools = tools; // shares `calls` and `script` by reference
    return copy;
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.calls.push({ messages, tools: this.boundTools.map((t) => t.name), bound: this.boundTools });
    const next = this.script.shift();
    if (!next) throw new Error("ScriptedChatModel: script exhausted");
    const message = typeof next === "function" ? await next(messages) : next;
    return { generations: [{ message, text: String(message.content) }] };
  }
}
