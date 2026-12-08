import { BEGIN_MESSAGE, type TranscriptMessage } from "./host.js";

/**
 * What a subscription host's session said and did, kept in the form that belongs to no host, so a Context Bound can
 * hand it to a later session (ADR 0010). The host reports what it sees; the system prompt never goes in.
 */
export function transcriptRecorder() {
  const messages: TranscriptMessage[] = [];
  const replies = new Map<string, TranscriptMessage>();
  return {
    /** The user messages a `send` delivered, as the Step gave them. */
    prompts(texts: string[]) {
      for (const text of texts.length > 0 ? texts : [BEGIN_MESSAGE]) messages.push({ role: "user", text });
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
    toolResult(callId: string, name: string, text: string) {
      messages.push({ role: "tool", text, toolCallId: callId, name });
    },
    messages: (): TranscriptMessage[] => messages.map((m) => ({ ...m })),
  };
}

/**
 * The earlier messages of a conversation as text, for a host whose session can only be started with a prompt. It is
 * put ahead of the first message the session is sent, and says it is history, not a request.
 */
export function replayText(prior: TranscriptMessage[]): string {
  const body = prior.map((m) => {
    if (m.role === "user") return `[user]\n${m.text}`;
    if (m.role === "tool") return `[result of ${m.name ?? "a tool"}]\n${m.text}`;
    const calls = (m.toolCalls ?? []).map((c) => `[called ${c.name} ${JSON.stringify(c.args)}]`);
    return ["[you]", m.text, ...calls].filter(Boolean).join("\n");
  });
  return [
    "# Earlier in this conversation",
    "You already did what follows, in this order. It is history, not a request: carry on from it.",
    ...body,
    "# End of the earlier conversation",
  ].join("\n\n");
}
