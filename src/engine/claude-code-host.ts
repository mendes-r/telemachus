/**
 * The claude-code Provider: the Claude Agent SDK runs only the model loop, on the user's Claude Code login. Every
 * built-in tool, setting, skill and MCP server of Claude Code is switched off (ADR 0006).
 */
import {
  createSdkMcpServer,
  query as sdkQuery,
  type AccountInfo,
  type Options,
  type SDKMessage,
  type SDKRateLimitInfo,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { BEGIN_MESSAGE, LimitReachedError, type HostAdapter, type HostSession, type SessionRequest } from "./host.js";
import type { Env } from "./providers.js";

export type ClaudeQuery = typeof sdkQuery;

/** The name of the in-process MCP server that offers Telemachus's tools; the model sees `mcp__tm__<tool>`. */
const SERVER = "tm";
const PREFIX = `mcp__${SERVER}__`;

/** Variables that would make Claude Code bill an API key or another provider instead of the user's own login. */
const OVERRIDES_LOGIN = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_ANTHROPIC_AWS",
  "CLAUDE_CODE_USE_MANTLE",
];

function hostEnv(env: Env): Env {
  // The SDK replaces the subprocess environment with this one, so it must be complete.
  const merged: Env = { ...process.env, ...env, CLAUDE_AGENT_SDK_CLIENT_APP: "telemachus" };
  for (const name of OVERRIDES_LOGIN) delete merged[name];
  return merged;
}

/** Options every Claude Code process gets: nothing of the user's or the project's is loaded or kept. */
const lockdown = (env: Env): Options => ({
  tools: [],
  settingSources: [],
  strictMcpConfig: true,
  skills: [],
  permissionMode: "dontAsk",
  persistSession: false,
  settings: { autoMemoryEnabled: false },
  env: hostEnv(env),
});

/** Telemachus's tools as an in-process MCP server. Their JSON Schemas are passed on as they are. */
function toolServer(request: SessionRequest, ended: () => void) {
  const server = createSdkMcpServer({ name: SERVER, tools: [] });
  server.instance.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: request.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: { ...t.inputSchema, type: "object" as const },
      // Otherwise Claude Code may defer a tool behind a search tool the session does not have.
      _meta: { "anthropic/alwaysLoad": true },
    })),
  }));
  server.instance.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const id = params._meta?.["claudecode/toolUseId"];
    const result = await request.callTool(params.name, params.arguments ?? {}, typeof id === "string" ? id : undefined);
    if (result.endsStep) ended();
    return { content: [{ type: "text" as const, text: result.text }], ...(result.isError ? { isError: true } : {}) };
  });
  return server;
}

/** A queue of user messages the SDK reads for as long as the session is open. */
function userInput() {
  const queue: SDKUserMessage[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  return {
    push(texts: string[]) {
      queue.push({
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: texts.map((text) => ({ type: "text", text })) },
      });
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
    async *[Symbol.asyncIterator]() {
      while (!closed) {
        const next = queue.shift();
        if (next) yield next;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}

/** The SDK does not document the unit of `resetsAt`: seconds since the epoch, unless too large to be. */
function resetTime(resetsAt: number | undefined): string | undefined {
  if (resetsAt === undefined) return undefined;
  const date = new Date(resetsAt < 1e12 ? resetsAt * 1000 : resetsAt);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function startSession(query: ClaudeQuery, request: SessionRequest): HostSession {
  const abort = new AbortController();
  const aborted = new Promise<undefined>((resolve) => abort.signal.addEventListener("abort", () => resolve(undefined)));
  const stop = () => abort.abort();
  if (request.signal.aborted) stop();
  else request.signal.addEventListener("abort", stop, { once: true });

  /** A tool result ended the Step, so Claude Code must not call the model again. */
  let stepEnded = false;
  const input = userInput();
  const offered = new Set(request.tools.map((t) => t.name));
  const options: Options = {
    ...lockdown(request.env),
    model: request.model,
    systemPrompt: request.systemPrompt,
    cwd: request.cwd,
    mcpServers: offered.size > 0 ? { [SERVER]: toolServer(request, () => (stepEnded = true)) } : {},
    allowedTools: [...offered].map((name) => PREFIX + name),
    hooks: {
      PostToolUse: [
        { hooks: [async () => (stepEnded ? { continue: false, stopReason: "The Step has its Output." } : {})] },
      ],
    },
    includePartialMessages: true,
    abortController: abort,
    // A backstop only: the engine's own count must be reached first.
    ...(request.turnLimit === undefined ? {} : { maxTurns: request.turnLimit + 1 }),
  };

  let running: ReturnType<ClaudeQuery> | undefined;
  let messages: AsyncIterator<SDKMessage> | undefined;
  /** Model calls already reported as Turns. */
  const counted = new Set<string>();
  /** False when the engine refuses the Turn. */
  const turn = (id: string) => {
    if (counted.has(id)) return true;
    counted.add(id);
    return request.turnStarted();
  };
  // What has been reported so far: the SDK's totals cover the whole session.
  const reported = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
  const report = (inputTokens: number, outputTokens: number, estimatedCostUsd = 0) => {
    reported.inputTokens += inputTokens;
    reported.outputTokens += outputTokens;
    reported.estimatedCostUsd += estimatedCostUsd;
    request.usage({ inputTokens, outputTokens, estimatedCostUsd });
  };
  let limit: SDKRateLimitInfo | undefined;

  return {
    async send(prompts) {
      if (abort.signal.aborted) return "";
      input.push(prompts.length > 0 ? prompts : [BEGIN_MESSAGE]);
      running ??= query({ prompt: input, options });
      messages ??= running[Symbol.asyncIterator]();
      /** Text of the latest reply. */
      let last = { id: "", text: "" };
      let failure: Error | undefined;
      for (;;) {
        let next: IteratorResult<SDKMessage> | undefined;
        try {
          next = await Promise.race([messages.next(), aborted]);
        } catch (e) {
          if (abort.signal.aborted) return "";
          throw failure ?? e;
        }
        if (!next) return "";
        if (next.done) throw failure ?? new Error("Claude Code ended the session without a result");
        const message = next.value;
        if (message.type === "stream_event" && message.parent_tool_use_id === null) {
          const event = message.event;
          if (event.type === "message_start") {
            if (!turn(event.message.id)) return "";
            const u = event.message.usage;
            report(u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), 0);
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            request.text(event.delta.text);
          } else if (event.type === "message_delta") {
            report(0, event.usage.output_tokens);
          } else if (event.type === "message_stop") {
            request.replyEnded();
          }
        } else if (message.type === "assistant" && message.parent_tool_use_id === null) {
          const { id, content } = message.message;
          const text = content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
          // A cut-off reply is still a reply; every other error is the end of the Step.
          if (message.error && message.error !== "max_output_tokens") {
            const reason = text || `Claude Code reported "${message.error}"`;
            failure =
              message.error === "rate_limit" || message.error === "billing_error"
                ? new LimitReachedError(reason, resetTime(limit?.resetsAt))
                : new Error(reason);
            continue;
          }
          // One model call yields an assistant message per content block, all with the same id.
          if (!turn(id)) return "";
          if (last.id !== id) last = { id, text: "" };
          last.text += text;
          for (const block of content) {
            if (block.type !== "tool_use") continue;
            const name = block.name.startsWith(PREFIX) ? block.name.slice(PREFIX.length) : block.name;
            // Claude Code rejects a tool it was not given by itself; this records the refusal as on any Provider.
            if (!offered.has(name)) await request.callTool(name, block.input, block.id);
          }
        } else if (message.type === "rate_limit_event") {
          // The rejected window is the one to wait for; later events may describe other windows.
          if (message.rate_limit_info.status === "rejected" || limit?.status !== "rejected")
            limit = message.rate_limit_info;
        } else if (message.type === "result") {
          const models = Object.values(message.modelUsage ?? {});
          const inputTokens = models.reduce(
            (n, m) => n + m.inputTokens + m.cacheReadInputTokens + m.cacheCreationInputTokens,
            0,
          );
          const outputTokens = models.reduce((n, m) => n + m.outputTokens, 0);
          report(
            Math.max(0, inputTokens - reported.inputTokens),
            Math.max(0, outputTokens - reported.outputTokens),
            Math.max(0, (message.total_cost_usd ?? 0) - reported.estimatedCostUsd),
          );
          if (failure) throw failure;
          if (message.subtype !== "success")
            throw new Error(`Claude Code failed (${message.subtype}): ${message.errors.join("; ")}`);
          if (message.is_error) throw new Error(`Claude Code failed: ${message.result}`);
          return last.text;
        }
      }
    },
    async close() {
      request.signal.removeEventListener("abort", stop);
      input.close();
      running?.close();
    },
  };
}

const NOT_SIGNED_IN = "Claude Code is not signed in. Run `claude` in a terminal and sign in.";
/** How long a sign-in check is believed. A missing login is re-checked soon, so signing in is noticed. */
const SIGNED_IN_TTL_MS = 5 * 60_000;
const SIGNED_OUT_TTL_MS = 10_000;
const PROBE_TIMEOUT_MS = 20_000;

const isSignedIn = (account: AccountInfo | undefined) =>
  !!account &&
  (!!account.email ||
    !!account.subscriptionType ||
    [account.tokenSource, account.apiKeySource].some((source) => !!source && source !== "none"));

/** Asks Claude Code who is signed in. No user message is ever sent, so no model is called. */
async function probeSignIn(query: ClaudeQuery, env: Env): Promise<string | undefined> {
  const input = userInput();
  let running: ReturnType<ClaudeQuery> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    running = query({ prompt: input, options: lockdown(env) });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), PROBE_TIMEOUT_MS);
    });
    const { account } = await Promise.race([running.initializationResult(), timeout]);
    return isSignedIn(account) ? undefined : NOT_SIGNED_IN;
  } catch (e) {
    return `${NOT_SIGNED_IN} (Checking failed: ${e instanceof Error ? e.message : String(e)})`;
  } finally {
    clearTimeout(timer);
    input.close();
    running?.close();
  }
}

/** The adapter for the claude-code Provider. `query` is the Agent SDK's, replaced in tests. */
export function claudeCodeHost({ query = sdkQuery }: { query?: ClaudeQuery } = {}): HostAdapter {
  const open = new Set<HostSession>();
  let checked: { problem: Promise<string | undefined>; until: number } | undefined;
  return {
    async startSession(request) {
      const session = startSession(query, request);
      open.add(session);
      return {
        send: (messages) => session.send(messages),
        async close() {
          open.delete(session);
          await session.close();
        },
      };
    },
    signInProblem(env) {
      if (!checked || Date.now() >= checked.until) {
        // Callers that arrive while the check runs share it.
        const entry = { problem: probeSignIn(query, env), until: Infinity };
        void entry.problem.then((p) => (entry.until = Date.now() + (p ? SIGNED_OUT_TTL_MS : SIGNED_IN_TTL_MS)));
        checked = entry;
      }
      return checked.problem;
    },
    async close() {
      await Promise.all([...open].map((s) => s.close()));
    },
  };
}
