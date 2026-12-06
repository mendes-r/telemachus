import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { concat } from "@langchain/core/utils/stream";
import type { HostAdapter } from "./host.js";

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((p) => (typeof p === "string" ? p : ((p as { text?: string }).text ?? ""))).join("");
  return "";
};

/** The API Providers: Telemachus drives the model loop itself over a LangChain chat model. */
export function chatModelHost(model: BaseChatModel): HostAdapter {
  return {
    async startSession(request) {
      const offered = request.tools.map((t) =>
        tool(async () => "", { name: t.name, description: t.description, schema: t.inputSchema as never }),
      );
      const callable =
        offered.length > 0
          ? (model as BaseChatModel & { bindTools: (t: unknown[]) => BaseChatModel }).bindTools(offered)
          : model;
      let replies = 0;
      const messages: BaseMessage[] = [new SystemMessage(request.systemPrompt)];
      return {
        async send(prompts) {
          messages.push(...prompts.map((p) => new HumanMessage(p)));
          while (request.turnStarted()) {
            let reply: any;
            let text = "";
            try {
              for await (const chunk of await callable.stream(messages, { signal: request.signal })) {
                reply = reply === undefined ? chunk : concat(reply, chunk);
                const delta = textOf(chunk.content);
                if (!delta) continue;
                text += delta;
                request.text(delta);
              }
            } finally {
              request.usage({
                inputTokens: reply?.usage_metadata?.input_tokens ?? 0,
                outputTokens: reply?.usage_metadata?.output_tokens ?? 0,
              });
              request.replyEnded();
            }
            messages.push(reply as BaseMessage);
            const calls: { name: string; args: unknown; id?: string }[] = reply?.tool_calls ?? [];
            if (calls.length === 0) return text;
            const replyId = `reply-${++replies}`;
            const ids = calls.map((c, i) => c.id ?? `${replyId}-${i}`);
            request.replyCalls(
              replyId,
              calls.map((c, i) => ({ name: c.name, callId: ids[i], args: c.args })),
            );
            let ended = false;
            for (const [i, call] of calls.entries()) {
              const result = await request.callTool(call.name, call.args, ids[i], replyId);
              ended ||= !!result.endsStep;
              messages.push(new ToolMessage({ content: result.text, tool_call_id: ids[i], name: call.name }));
            }
            if (ended) return text;
          }
          return "";
        },
        async close() {},
      };
    },
  };
}
