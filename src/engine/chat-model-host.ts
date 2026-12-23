import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { concat } from "@langchain/core/utils/stream";
import { imageCount } from "./answer-image-rules.js";
import {
  ContextOverflowError,
  ImageRefusedError,
  imageRefs,
  userMessage,
  type HostAdapter,
  type HostImage,
  type PriorMessage,
  type TranscriptMessage,
} from "./host.js";
import { refusesImage } from "./refused-image.js";

/** Whether an API's error says the request was larger than the model's context window, as the common APIs word it. */
const overflows = (e: unknown): boolean => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  return (
    code === "context_length_exceeded" ||
    (typeof message === "string" &&
      /context[_ ](length|window)|prompt is too long|too many tokens|maximum context|exceeds? the (model's )?(context|token) limit|input is too long/i.test(
        message,
      ))
  );
};

/** Whether an API's error says it refused the request because of an image. Clients name the parts differently. */
const refusedImage = (e: unknown): boolean => {
  const said = (e ?? {}) as Record<"message" | "status" | "status_code" | "code" | "param", unknown>;
  const string = (value: unknown) => (typeof value === "string" ? value : undefined);
  const status = said.status ?? said.status_code;
  return refusesImage({
    message: string(said.message),
    status: typeof status === "number" ? status : undefined,
    code: string(said.code),
    param: string(said.param),
  });
};

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((p) => (typeof p === "string" ? p : ((p as { text?: string }).text ?? ""))).join("");
  return "";
};

/**
 * The reasoning a chunk carries, for a model that sends it unasked: thinking blocks in the content, or the
 * `reasoning_content` that Ollama and OpenAI-compatible servers add beside it. Nothing is asked of the model for it.
 */
const reasoningOf = (chunk: { content: unknown; additional_kwargs?: Record<string, unknown> }): string => {
  const extra = chunk.additional_kwargs?.reasoning_content;
  if (typeof extra === "string") return extra;
  if (!Array.isArray(chunk.content)) return "";
  return chunk.content
    .map((p) => (p as { thinking?: string; reasoning?: string }).thinking ?? p?.reasoning ?? "")
    .join("");
};

/** A user message with its images, in the form every API Provider's client turns into its own. */
const humanMessage = ({ text, images }: { text: string; images: HostImage[] }) =>
  new HumanMessage(
    images.length === 0
      ? text
      : {
          content: [
            { type: "text", text },
            ...images.map(({ type, data }) => ({
              type: "image_url" as const,
              image_url: { url: `data:${type};base64,${data}` },
            })),
          ],
        },
  );

/** Most APIs take only text in a tool's result, so its images go in a message right after the results. */
const imagesOf = (images: HostImage[]): BaseMessage[] =>
  images.length === 0
    ? []
    : [humanMessage({ text: `[${imageCount(images.length)}, part of the Answer above]`, images })];

const toMessages = (prior: PriorMessage[]): BaseMessage[] => {
  const messages: BaseMessage[] = [];
  let images: HostImage[] = [];
  for (const [i, m] of prior.entries()) {
    messages.push(toMessage(m));
    if (m.role !== "tool") continue;
    images.push(...(m.images ?? []));
    // The results of one reply must follow each other, so the images wait for the last of them.
    if (prior[i + 1]?.role === "tool") continue;
    messages.push(...imagesOf(images));
    images = [];
  }
  return messages;
};

const toMessage = (m: PriorMessage): BaseMessage =>
  m.role === "user"
    ? humanMessage({ text: m.text, images: m.images ?? [] })
    : m.role === "tool"
      ? new ToolMessage({ content: m.text, tool_call_id: m.toolCallId ?? "", name: m.name })
      : new AIMessage({
          content: m.text,
          tool_calls: (m.toolCalls ?? []).map((c) => ({
            id: c.id,
            name: c.name,
            args: c.args as Record<string, unknown>,
          })),
        });

const replyTranscript = (m: AIMessage): TranscriptMessage => {
  const calls = m.tool_calls ?? [];
  return {
    role: "assistant",
    text: textOf(m.content),
    ...(calls.length
      ? { toolCalls: calls.map((c, i) => ({ id: c.id ?? `call-${i}`, name: c.name, args: c.args })) }
      : {}),
  };
};

/**
 * LangChain adds its LangSmith tracer, when the shell asks for tracing (`LANGSMITH_TRACING` and the like), to every
 * call that has no handler of that tracer's name. This does nothing under that name, so such a call isn't traced.
 * Turning tracing off around the call doesn't work: `stream` starts a context of its own.
 */
class NoLangSmith extends BaseCallbackHandler {
  name = "langchain_tracer";
}

export interface ChatModelHostOptions {
  /** False to keep the calls out of LangSmith. */
  langSmith?: boolean;
}

/** The API Providers: Telemachus drives the model loop itself over a LangChain chat model. */
export function chatModelHost(model: BaseChatModel, { langSmith = true }: ChatModelHostOptions = {}): HostAdapter {
  return {
    // No API says beforehand which of its models can see, so it is tried.
    whyNoImages: async () => undefined,
    async startSession(request) {
      const offered = request.tools.map((t) =>
        tool(async () => "", { name: t.name, description: t.description, schema: t.inputSchema as never }),
      );
      const callable =
        offered.length > 0
          ? (model as BaseChatModel & { bindTools: (t: unknown[]) => BaseChatModel }).bindTools(offered)
          : model;
      let replies = 0;
      const prior = request.priorMessages ?? [];
      const messages: BaseMessage[] = [new SystemMessage(request.systemPrompt), ...toMessages(prior)];
      /** What the session added, as a transcript holds it: the images with the text they belong to, by name. */
      const added: TranscriptMessage[] = [];
      let holdsImage = prior.some((m) => m.images?.length);
      return {
        transcript: () => [...added],
        async send(prompts) {
          for (const prompt of prompts.map(userMessage)) {
            messages.push(humanMessage(prompt));
            added.push({ role: "user", ...imageRefs(prompt) });
            holdsImage ||= prompt.images.length > 0;
          }
          while (request.turnStarted()) {
            let reply: any;
            let text = "";
            // An image is never sent to LangSmith, which would keep it: a call that holds one isn't traced there.
            const callbacks = langSmith && !holdsImage ? {} : { callbacks: [new NoLangSmith()] };
            try {
              for await (const chunk of await callable.stream(messages, { signal: request.signal, ...callbacks })) {
                reply = reply === undefined ? chunk : concat(reply, chunk);
                request.reasoning(reasoningOf(chunk));
                const delta = textOf(chunk.content);
                if (!delta) continue;
                text += delta;
                request.text(delta);
              }
            } catch (e) {
              if (overflows(e)) throw new ContextOverflowError(e instanceof Error ? e.message : String(e));
              if (reply === undefined && refusedImage(e)) throw new ImageRefusedError(e, true);
              throw e;
            } finally {
              request.usage({
                inputTokens: reply?.usage_metadata?.input_tokens ?? 0,
                outputTokens: reply?.usage_metadata?.output_tokens ?? 0,
              });
              request.replyEnded();
            }
            messages.push(reply as BaseMessage);
            added.push(replyTranscript(reply));
            const calls: { name: string; args: unknown; id?: string }[] = reply?.tool_calls ?? [];
            if (calls.length === 0) return text;
            const replyId = `reply-${++replies}`;
            const ids = calls.map((c, i) => c.id ?? `${replyId}-${i}`);
            request.replyCalls(
              replyId,
              calls.map((c, i) => ({ name: c.name, callId: ids[i], args: c.args })),
            );
            let ended = false;
            const images: HostImage[] = [];
            for (const [i, call] of calls.entries()) {
              const result = await request.callTool(call.name, call.args, ids[i], replyId);
              ended ||= !!result.endsStep;
              messages.push(new ToolMessage({ content: result.text, tool_call_id: ids[i], name: call.name }));
              added.push({ role: "tool", ...imageRefs(result), toolCallId: ids[i], name: call.name });
              images.push(...(result.images ?? []));
            }
            messages.push(...imagesOf(images));
            holdsImage ||= images.length > 0;
            if (ended) return text;
          }
          return "";
        },
        async close() {},
      };
    },
  };
}
