/**
 * The claude-code Provider: the Claude Agent SDK runs only the model loop, on the user's Claude Code login. Every
 * built-in tool, setting, skill and MCP server of Claude Code is switched off (ADR 0006).
 */
import type {
  createSdkMcpServer,
  deleteSession as sdkDeleteSession,
  query as sdkQuery,
  AccountInfo,
  Options,
  SDKMessage,
  SDKRateLimitInfo,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  BEGIN_MESSAGE,
  ImageRefusedError,
  LimitReachedError,
  userMessage,
  type HostAdapter,
  type HostModel,
  type HostSession,
  type SessionRequest,
  type ToolResult,
  type UserMessage,
} from "./host.js";
import { loadOptionalSdk, SdkMissingError } from "./optional-sdk.js";
import type { Env } from "./providers.js";
import { refusesImage } from "./refused-image.js";
import { replay, transcriptRecorder } from "./transcript.js";

export type ClaudeQuery = typeof sdkQuery;

/** The parts of the Agent SDK this adapter uses. */
interface Sdk {
  query: ClaudeQuery;
  createSdkMcpServer: typeof createSdkMcpServer;
  deleteSession: typeof sdkDeleteSession;
}

/** The name of the in-process MCP server that offers Telemachus's tools; the model sees `mcp__tm__<tool>`. */
const SERVER = "tm";
const PREFIX = `mcp__${SERVER}__`;

/**
 * Variables of the environment that would make Claude Code bill an API key or another provider, send requests
 * somewhere else or answer with another model than the Step names. Everything else is the user's own to set, login
 * settings such as `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CONFIG_DIR` included.
 */
const OVERRIDES =
  /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL|UNIX_SOCKET|CUSTOM_HEADERS|MODEL|SMALL_FAST_MODEL|DEFAULT_.*MODEL.*)|CLAUDE_CODE_(SUBAGENT_MODEL|USE_(BEDROCK|VERTEX|FOUNDRY|ANTHROPIC_AWS|MANTLE)))$/i;

function hostEnv(env: Env): Env {
  // The SDK replaces the subprocess environment with this one, so it must be complete.
  const own = Object.fromEntries(Object.entries(env).filter(([name]) => !OVERRIDES.test(name)));
  return { ...own, CLAUDE_AGENT_SDK_CLIENT_APP: "telemachus" };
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
function toolServer(
  sdk: Sdk,
  request: SessionRequest,
  replyOf: Map<string, string>,
  ended: () => void,
  recorded: (callId: string | undefined, name: string, result: ToolResult) => void,
) {
  const server = sdk.createSdkMcpServer({ name: SERVER, tools: [] });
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
    const callId = typeof id === "string" ? id : undefined;
    const result = await request.callTool(
      params.name,
      params.arguments ?? {},
      callId,
      callId === undefined ? undefined : replyOf.get(callId),
    );
    recorded(callId, params.name, result);
    if (result.endsStep) ended();
    return {
      content: [
        { type: "text" as const, text: result.text },
        ...(result.images ?? []).map(({ data, type }) => ({ type: "image" as const, data, mimeType: type })),
      ],
      ...(result.isError ? { isError: true } : {}),
    };
  });
  // An Operator Question holds a call open for as long as the Operator takes: the call must neither be moved to the
  // background nor time out. No `timeout` is set (the default is unbounded unless MCP_TOOL_TIMEOUT is). The option
  // is read by the SDK at run time but missing from its type definitions.
  const unbackgrounded = { disableAutoBackground: true };
  return { ...server, ...unbackgrounded };
}

type ContentBlock = Exclude<SDKUserMessage["message"]["content"], string>[number];

/** A message as the content blocks the Messages API takes: its text, then its images. */
const contentOf = (message: UserMessage): ContentBlock[] => {
  const { text, images } = userMessage(message);
  return [
    { type: "text", text },
    ...images.map(
      ({ type, data }) =>
        ({ type: "image", source: { type: "base64", media_type: type, data } }) as Extract<
          ContentBlock,
          { type: "image" }
        >,
    ),
  ];
};

/**
 * What Claude Code adds to the message it puts in place of a reply when a call failed. Read in what it sends, and
 * missing from the SDK's type definitions.
 */
interface ApiError {
  api_error?: string;
  api_error_params?: { media?: string };
  api_error_status?: number;
}

/** A queue of user messages the SDK reads for as long as the session is open. */
function userInput() {
  const queue: SDKUserMessage[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  return {
    push(messages: UserMessage[]) {
      queue.push({
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: messages.flatMap(contentOf) },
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

function startSession(sdk: Sdk, env: Env, request: SessionRequest): HostSession {
  const abort = new AbortController();
  const aborted = new Promise<undefined>((resolve) => abort.signal.addEventListener("abort", () => resolve(undefined)));
  const stop = () => abort.abort();
  if (request.signal.aborted) stop();
  else request.signal.addEventListener("abort", stop, { once: true });

  /** A tool result ended the Step, so Claude Code must not call the model again. */
  let stepEnded = false;
  const input = userInput();
  const transcript = transcriptRecorder();
  /** The earlier messages are put ahead of the first thing the session is sent, and only that. */
  let replayed = false;
  const offered = new Set(request.tools.map((t) => t.name));
  /** The reply (model call) each tool call was asked for in. */
  const replyOf = new Map<string, string>();
  const options: Options = {
    ...lockdown(env),
    // Only a session a Context Bound will continue is kept: every other one leaves nothing behind (ADR 0006). Claude
    // Code writes the images of a session it keeps to files of its own, so the engine never keeps one that may have any.
    persistSession: !!request.keep || !!request.resume,
    ...(request.resume ? { resume: request.resume } : {}),
    model: request.model,
    systemPrompt: request.systemPrompt,
    cwd: request.cwd,
    mcpServers:
      offered.size > 0
        ? {
            [SERVER]: toolServer(
              sdk,
              request,
              replyOf,
              () => (stepEnded = true),
              (callId, name, result) => transcript.toolResult(callId ?? `call-${name}`, name, result),
            ),
          }
        : {},
    allowedTools: [...offered].map((name) => PREFIX + name),
    hooks: {
      PostToolUse: [
        { hooks: [async () => (stepEnded ? { continue: false, stopReason: "The Step has its Output." } : {})] },
      ],
    },
    includePartialMessages: true,
    // Newer models think without showing it unless asked. The flag changes only what is shown, never how much the
    // model thinks or what it costs; the SDK's `thinking` option would also set the thinking mode.
    extraArgs: { "thinking-display": "summarized" },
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
  /** Claude Code's name for this session, read from its messages. */
  let sessionId: string | undefined;

  return {
    handle: () => sessionId,
    transcript: () => transcript.messages(),
    async send(prompts) {
      if (abort.signal.aborted) return "";
      transcript.prompts(prompts);
      const opening = prompts.length > 0 ? prompts : [BEGIN_MESSAGE];
      const prior = replayed ? [] : (request.priorMessages ?? []);
      replayed = true;
      input.push(prior.length > 0 ? [replay(prior), ...opening] : opening);
      running ??= sdk.query({ prompt: input, options });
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
        if ("session_id" in message && typeof message.session_id === "string") sessionId = message.session_id;
        if (message.type === "stream_event" && message.parent_tool_use_id === null) {
          const event = message.event;
          if (event.type === "message_start") {
            if (!turn(event.message.id)) return "";
            const u = event.message.usage;
            report(u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), 0);
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            request.text(event.delta.text);
          } else if (event.type === "content_block_delta" && event.delta.type === "thinking_delta") {
            request.reasoning(event.delta.thinking);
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
            const { api_error, api_error_params, api_error_status } = message as ApiError;
            // It took the image out and is making the call again: not an end, and not a Turn of its own.
            if (api_error === "media_removed" && api_error_params?.media === "image") {
              request.imageLeftOut();
              continue;
            }
            const reason = text || `Claude Code reported "${message.error}"`;
            failure =
              message.error === "rate_limit" || message.error === "billing_error"
                ? new LimitReachedError(reason, resetTime(limit?.resetsAt))
                : refusesImage({ message: reason, status: api_error_status })
                  ? // Claude Code says what a call was only once it answers, so a refused one was not counted.
                    new ImageRefusedError(new Error(reason), false)
                  : new Error(reason);
            continue;
          }
          // One model call yields an assistant message per content block, all with the same id.
          if (!turn(id)) return "";
          if (last.id !== id) last = { id, text: "" };
          last.text += text;
          // Announced block by block: a call that has already started when the extract block arrives still runs.
          const calls = content.flatMap((block) => {
            if (block.type !== "tool_use") return [];
            replyOf.set(block.id, id);
            return [
              {
                name: block.name.startsWith(PREFIX) ? block.name.slice(PREFIX.length) : block.name,
                callId: block.id,
                args: block.input,
              },
            ];
          });
          transcript.reply(
            id,
            text,
            calls.map((c) => ({ id: c.callId, name: c.name, args: c.args })),
          );
          if (calls.length > 0) request.replyCalls(id, calls);
        } else if (message.type === "system" && message.subtype === "compact_boundary") {
          const { pre_tokens, post_tokens } = message.compact_metadata;
          request.compacted({
            tokensBefore: pre_tokens,
            ...(post_tokens !== undefined ? { tokensAfter: post_tokens } : {}),
          });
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

const NOT_SIGNED_IN =
  "Claude Code is not signed in with a Claude subscription. Run `claude` in a terminal and sign in with it.";
const MISSING_SDK =
  "The Claude Agent SDK is not installed. Run `npm install @anthropic-ai/claude-agent-sdk` to use claude-code.";
const PROBE_TIMEOUT_MS = 20_000;

/** Tokens made by `claude setup-token`, which are a subscription's although the account doesn't say so. */
const SUBSCRIPTION_TOKENS = ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR"];

/**
 * Only a subscription login will do: an API key, a Console sign-in or another backend would bill real money for what
 * Telemachus shows as an estimate. Claude Code calls an Anthropic sign-in without a subscription "Claude API".
 */
const isSignedIn = (account: AccountInfo | undefined) =>
  !!account &&
  (account.apiProvider ?? "firstParty") === "firstParty" &&
  [undefined, "none", "oauth"].includes(account.apiKeySource) &&
  ((!!account.subscriptionType && account.subscriptionType !== "Claude API") ||
    SUBSCRIPTION_TOKENS.includes(account.tokenSource ?? ""));

/** Asks Claude Code who is signed in and what it offers. No user message is ever sent, so no model is called. */
async function probe(
  load: () => Promise<Sdk>,
  env: Env,
): Promise<{ problem?: string; detail?: string; models: HostModel[] }> {
  const input = userInput();
  let running: ReturnType<ClaudeQuery> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    running = (await load()).query({ prompt: input, options: lockdown(env) });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), PROBE_TIMEOUT_MS);
    });
    const { account, models } = await Promise.race([running.initializationResult(), timeout]);
    if (!isSignedIn(account)) return { problem: NOT_SIGNED_IN, models: [] };
    return { models: models.map((m) => ({ id: m.value, name: m.displayName })) };
  } catch (e) {
    if (e instanceof SdkMissingError) return { problem: e.message, models: [] };
    const why = e instanceof Error ? e.message : String(e);
    return { problem: `${NOT_SIGNED_IN} Checking failed`, detail: why, models: [] };
  } finally {
    clearTimeout(timer);
    input.close();
    running?.close();
  }
}

/**
 * The adapter for the claude-code Provider. `query` is the Agent SDK's, replaced in tests. `env` is the merged
 * environment, read again for every session.
 */
export function claudeCodeHost({
  query,
  env = process.env,
  importSdk = () => import("@anthropic-ai/claude-agent-sdk"),
  deleteSession,
}: {
  query?: ClaudeQuery;
  env?: Env;
  importSdk?: () => Promise<Sdk>;
  /** Replaced in tests: deletes a kept session. */
  deleteSession?: typeof sdkDeleteSession;
} = {}): HostAdapter {
  const open = new Set<HostSession>();
  const load = async (): Promise<Sdk> => {
    const sdk = await loadOptionalSdk(importSdk, MISSING_SDK);
    return { ...sdk, ...(query ? { query } : {}), ...(deleteSession ? { deleteSession } : {}) };
  };
  return {
    async discard(handle) {
      try {
        await (await load()).deleteSession(handle);
      } catch {
        // Already gone, or never written: nothing is left to delete.
      }
    },
    async startSession(request) {
      const session = startSession(await load(), env, request);
      open.add(session);
      return {
        send: (messages) => session.send(messages),
        transcript: () => session.transcript?.() ?? [],
        handle: () => session.handle?.(),
        async close() {
          open.delete(session);
          await session.close();
        },
      };
    },
    status: () => probe(load, env),
    // Every model Claude Code offers can see.
    whyNoImages: async () => undefined,
    async close() {
      await Promise.all([...open].map((s) => s.close()));
    },
  };
}
