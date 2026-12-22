import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ClaudeQuery } from "../../src/engine/claude-code-host.js";

/**
 * Stands in for the Claude Agent SDK's `query`, so the adapter runs offline. A script yields the SDK messages of one
 * session; its tool calls go through the in-process MCP server the adapter passed, over the real MCP protocol.
 */
export interface FakeClaude {
  options: any;
  /** The content of the next user message the adapter sends. */
  nextUser(): Promise<string>;
  /** The same, as the content blocks it is made of. */
  nextContent(): Promise<any[]>;
  /** Calls a tool the way Claude Code does, then runs the PostToolUse hooks; `stopped` says a hook ended the loop. */
  call(
    name: string,
    args: unknown,
    toolUseId?: string,
  ): Promise<{ text: string; content: any[]; isError: boolean; stopped: boolean }>;
  listTools(): Promise<{ name: string; inputSchema: unknown; _meta?: unknown }[]>;
}

export type FakeScript = (claude: FakeClaude) => AsyncGenerator<unknown>;

export interface FakeSessionLog {
  options: any;
  closed: boolean;
}

export const SIGNED_IN = { email: "someone@example.com", subscriptionType: "max", apiProvider: "firstParty" };

export function fakeClaudeQuery(scripts: FakeScript[], account: object = SIGNED_IN, models: object[] = []) {
  const sessions: FakeSessionLog[] = [];
  const probes: FakeSessionLog[] = [];
  let sessionCount = 0;
  const query = ((request: { prompt: AsyncIterable<any>; options: any }) => {
    const { options, prompt } = request;
    const log = { options, closed: false };
    const input = prompt[Symbol.asyncIterator]();
    let client: Promise<Client> | undefined;
    const connect = () =>
      (client ??= (async () => {
        const [near, far] = InMemoryTransport.createLinkedPair();
        const c = new Client({ name: "fake-claude", version: "0" });
        await options.mcpServers.tm.instance.connect(far);
        await c.connect(near);
        return c;
      })());
    const claude: FakeClaude = {
      options,
      async nextUser() {
        const { value } = await input.next();
        const content = value.message.content;
        return typeof content === "string" ? content : content.map((b: { text: string }) => b.text).join("\n\n");
      },
      async nextContent() {
        const { value } = await input.next();
        return value.message.content;
      },
      async call(name, args, toolUseId) {
        const result = (await (
          await connect()
        ).callTool({
          name,
          arguments: args as Record<string, unknown>,
          ...(toolUseId ? { _meta: { "claudecode/toolUseId": toolUseId } } : {}),
        })) as any;
        let stopped = false;
        for (const matcher of options.hooks?.PostToolUse ?? [])
          for (const hook of matcher.hooks) {
            const out = await hook({ hook_event_name: "PostToolUse", tool_name: `mcp__tm__${name}` }, undefined, {});
            stopped ||= out.continue === false;
          }
        return { text: result.content[0].text, content: result.content, isError: !!result.isError, stopped };
      },
      listTools: async () => (await (await connect()).listTools()).tools,
    };
    let generator: AsyncGenerator<unknown> | undefined;
    // A session says which it is on every message; a resumed one is the session it resumes.
    let sessionId = "";
    const iterator = () => {
      if (!generator) {
        const script = scripts.shift();
        if (!script) throw new Error("fakeClaudeQuery: no script left");
        sessions.push(log);
        sessionId = options.resume ?? `sess-${++sessionCount}`;
        generator = script(claude);
      }
      return generator;
    };
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const next = await iterator().next();
          if (!next.done && next.value && typeof next.value === "object")
            (next.value as { session_id?: string }).session_id ??= sessionId;
          return next;
        },
      }),
      async initializationResult() {
        probes.push(log);
        return { account, models };
      },
      close() {
        log.closed = true;
      },
    };
  }) as unknown as ClaudeQuery;
  return { query, sessions, probes };
}

interface Reply {
  thinking?: string;
  text?: string;
  toolUses?: { name: string; input?: unknown }[];
  usage?: { input: number; cacheRead?: number; output: number };
}

let messageId = 0;

/** The messages of one model call: stream events, and an assistant message per content block. */
export function* reply({ thinking, text, toolUses = [], usage = { input: 0, output: 0 } }: Reply = {}) {
  const id = `msg_${++messageId}`;
  const stream = (event: unknown) => ({ type: "stream_event", event, parent_tool_use_id: null });
  const assistant = (block: unknown) => ({
    type: "assistant",
    message: { id, content: [block] },
    parent_tool_use_id: null,
  });
  yield stream({
    type: "message_start",
    message: {
      id,
      usage: { input_tokens: usage.input, cache_read_input_tokens: usage.cacheRead ?? 0, output_tokens: 1 },
    },
  });
  if (thinking) yield stream({ type: "content_block_delta", delta: { type: "thinking_delta", thinking } });
  if (text) {
    yield stream({ type: "content_block_delta", delta: { type: "text_delta", text } });
    yield assistant({ type: "text", text });
  }
  for (const [i, t] of toolUses.entries())
    yield assistant({ type: "tool_use", id: `${id}_${i}`, name: t.name, input: t.input ?? {} });
  yield stream({ type: "message_delta", usage: { output_tokens: usage.output } });
  yield stream({ type: "message_stop" });
}

export function result(
  totals: { input?: number; cacheRead?: number; output?: number; cost?: number } = {},
  extra: object = {},
) {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    total_cost_usd: totals.cost ?? 0,
    modelUsage: {
      "claude-sonnet": {
        inputTokens: totals.input ?? 0,
        cacheReadInputTokens: totals.cacheRead ?? 0,
        cacheCreationInputTokens: 0,
        outputTokens: totals.output ?? 0,
      },
    },
    ...extra,
  };
}
