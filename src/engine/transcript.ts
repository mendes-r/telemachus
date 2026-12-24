import {
  BEGIN_MESSAGE,
  imageRefs,
  NOT_RUN,
  userMessage,
  type HostImage,
  type PriorMessage,
  type TranscriptMessage,
  type UserMessage,
} from "./host.js";

/**
 * What a subscription host's session said and did, kept in the form that belongs to no host, so a Context Bound can
 * hand it to a later session (ADR 0010). The host reports what it sees; the system prompt never goes in.
 */
export function transcriptRecorder() {
  const messages: TranscriptMessage[] = [];
  const replies = new Map<string, TranscriptMessage>();
  return {
    /** The user messages a `send` delivered, as the Step gave them. */
    prompts(prompts: UserMessage[]) {
      for (const prompt of prompts.length > 0 ? prompts : [BEGIN_MESSAGE])
        messages.push({ role: "user", ...imageRefs(userMessage(prompt)) });
    },
    /** A reply, or part of one: a host may report one reply block by block under the same `id`. */
    reply(id: string, text: string, calls: { id: string; name: string; args: unknown }[] = []) {
      let m = replies.get(id);
      if (!m) {
        m = { role: "assistant", text: "" };
        replies.set(id, m);
        messages.push(m);
      }
      m.text += text;
      if (calls.length > 0) m.toolCalls = [...(m.toolCalls ?? []), ...calls];
    },
    toolResult(callId: string, name: string, result: { text: string; images?: HostImage[] }) {
      messages.push({ role: "tool", ...imageRefs(result), toolCallId: callId, name });
    },
    messages: (): TranscriptMessage[] => messages.map((m) => ({ ...m })),
  };
}

/**
 * What a session that failed after its Output was accepted had added, made fit to start another session from: every
 * tool call has a result, as the APIs require, and the Output is in it. `ender` is the tool that submitted it.
 */
export function endedEarly(added: TranscriptMessage[], ender: string, output: string): TranscriptMessage[] {
  const messages: TranscriptMessage[] = [];
  let open: { id: string; name: string }[] = [];
  const answerOpen = () => {
    for (const { id, name } of open)
      messages.push({
        role: "tool",
        text: name === ender ? "Output received." : NOT_RUN.text,
        toolCallId: id,
        name,
      });
    open = [];
  };
  for (const m of added) {
    if (m.role === "tool") open = open.filter((c) => c.id !== m.toolCallId);
    else answerOpen();
    messages.push(m);
    if (m.toolCalls) open = [...m.toolCalls];
  }
  answerOpen();
  // The host failed before it reported the call.
  if (!messages.some((m) => m.toolCalls?.some((c) => c.name === ender)))
    messages.push({ role: "assistant", text: output });
  return messages;
}

/**
 * The earlier messages of a Context Bound as text, for a host whose session can only be started with a prompt. It is
 * put ahead of the first message the session is sent, and says it is history, not a request. The images of the
 * messages go with it, numbered in the text in the order `images` holds them.
 */
export function replay(prior: PriorMessage[]): { text: string; images: HostImage[] } {
  const images: HostImage[] = [];
  const attached = (m: PriorMessage) =>
    (m.images ?? []).map((image) => `\n[image ${images.push(image)} of those that follow this context]`).join("");
  const body = prior.map((m) => {
    if (m.role === "user") return `[user]\n${m.text}${attached(m)}`;
    if (m.role === "tool") return `[result of ${m.name ?? "a tool"}]\n${m.text}${attached(m)}`;
    const calls = (m.toolCalls ?? []).map((c) => `[called ${c.name} ${JSON.stringify(c.args)}]`);
    return ["[you]", m.text, ...calls].filter(Boolean).join("\n");
  });
  const text = [
    "# Earlier context",
    "You already did what follows, in this order. It is history, not a request: carry on from it.",
    ...body,
    "# End of the earlier context",
  ].join("\n\n");
  return { text, images };
}
