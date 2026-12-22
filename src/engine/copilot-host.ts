/**
 * The Copilot Provider: the Copilot SDK runs the model loop, and nothing else. The session is locked down so it adds
 * nothing to what the Step declared (ADR 0006).
 */
import type { CopilotClientOptions, SessionConfig, SessionEvent, Tool } from "@github/copilot-sdk";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  BEGIN_MESSAGE,
  LimitReachedError,
  userMessage,
  type HostAdapter,
  type SessionRequest,
  type UserMessage,
} from "./host.js";
import { loadOptionalSdk, SdkMissingError } from "./optional-sdk.js";
import type { Env } from "./providers.js";
import { replay, transcriptRecorder } from "./transcript.js";

/** The part of the SDK's `CopilotSession` the adapter uses, so tests can replace it. */
export interface CopilotSessionLike {
  sessionId: string;
  rpc: { options: { update(params: { continueOnAutoMode: boolean }): Promise<unknown> } };
  on(handler: (event: SessionEvent) => void): () => void;
  send(options: { prompt: string }): Promise<string>;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
}

/** The part of the SDK's `CopilotClient` the adapter uses. */
export interface CopilotClientLike {
  start(): Promise<void>;
  stop(): Promise<unknown>;
  getAuthStatus(): Promise<{ isAuthenticated: boolean }>;
  listModels(): Promise<
    {
      id: string;
      name: string;
      policy?: { state: string };
      capabilities?: { supports: { reasoningEffort: boolean } };
    }[]
  >;
  createSession(config: SessionConfig): Promise<CopilotSessionLike>;
  resumeSession(sessionId: string, config: SessionConfig): Promise<CopilotSessionLike>;
  deleteSession(sessionId: string): Promise<void>;
}

export interface CopilotHostOptions {
  /** The SDK, loaded on first use; replaced in tests. */
  importSdk?: () => Promise<CopilotSdk>;
  createClient?: (options: CopilotClientOptions) => CopilotClientLike | Promise<CopilotClientLike>;
  /** The token `gh` is signed in with, if any. */
  ghToken?: (env: Env) => Promise<string | undefined>;
  /** Where the runtime keeps its state, apart from the user's own `~/.copilot` and its settings. */
  baseDirectory?: string;
  /** The merged environment, read again each time the runtime starts. */
  env?: Env;
  /** How long the sign-in check may take. */
  signInTimeoutMs?: number;
}

const SIGNED_OUT = "Copilot is not signed in. Run `gh auth login`, or sign in to Copilot with `copilot login`.";

/**
 * Keys of the environment that would sign in as someone else, point the runtime elsewhere or change the model.
 * `COPILOT_GITHUB_TOKEN` is handed over as the login instead, and `GH_HOST` still says where the user signs in.
 */
const OVERRIDES =
  /^(COPILOT_(GITHUB_TOKEN|SDK_AUTH_TOKEN|API_TOKEN|API_URL|DEBUG_GITHUB_API_URL|HOME|MODEL|ALLOW_ALL|PROVIDERS_CONFIG|PROVIDER_.*)|GITHUB_COPILOT_API_TOKEN|GH_TOKEN|GITHUB_TOKEN)$/i;

const runtimeEnv = (env: Env): Env => Object.fromEntries(Object.entries(env).filter(([k]) => !OVERRIDES.test(k)));

async function ghAuthToken(env: Env): Promise<string | undefined> {
  try {
    const { stdout } = await promisify(execFile)("gh", ["auth", "token"], { env: env as NodeJS.ProcessEnv });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

const MISSING_SDK = "The Copilot SDK is not installed. Run `npm install @github/copilot-sdk` to use copilot.";

type CopilotSdk = typeof import("@github/copilot-sdk");

/** How long an aborted session gets to report that it is idle. */
const ABORT_GRACE_MS = 5000;
const SIGN_IN_TIMEOUT_MS = 20_000;

export function createCopilotHost(options: CopilotHostOptions = {}): HostAdapter {
  const importSdk = options.importSdk ?? (() => import("@github/copilot-sdk"));
  const createClient =
    options.createClient ??
    (async (clientOptions: CopilotClientOptions) => {
      const { CopilotClient } = await loadOptionalSdk(importSdk, MISSING_SDK);
      return new CopilotClient(clientOptions) as unknown as CopilotClientLike;
    });
  const ghToken = options.ghToken ?? ghAuthToken;
  const baseDirectory = options.baseDirectory ?? join(homedir(), ".telemachus", "copilot");
  const env = options.env ?? process.env;
  const signInTimeoutMs = options.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS;
  let starting: Promise<CopilotClientLike> | undefined;
  /** The `GH_HOST` the runtime was started with. */
  let startedHost: string | undefined;
  /** Sessions that are open, which a restart would cut off. */
  let sessions = 0;
  /** Models that refused a reasoning summary: not asked for one again. */
  const refusedSummary = new Set<string>();

  /**
   * Whether to ask the model for a summary of its reasoning. Copilot doesn't say which models can give one, so only
   * those whose reasoning can be configured are asked; one that refuses is then run without.
   */
  const summarises = async (runtime: CopilotClientLike, model: string) => {
    if (refusedSummary.has(model)) return false;
    // The SDK asks for the list once and keeps it.
    const models = await runtime.listModels().catch(() => []);
    return models.find((m) => m.id === model)?.capabilities?.supports.reasoningEffort === true;
  };

  const start = async () => {
    const clean = runtimeEnv(env);
    // A classic token (`ghp_`) is not accepted by Copilot, so it must not hide a login that would work.
    const usable = (token: string | undefined) => (token?.startsWith("ghp_") ? undefined : token);
    const token = usable(env.COPILOT_GITHUB_TOKEN) ?? usable(await ghToken(clean));
    const client = await createClient({
      // No ambient features unless opted in.
      mode: "empty",
      baseDirectory,
      env: clean,
      logLevel: "error",
      ...(token ? { gitHubToken: token } : { useLoggedInUser: true }),
    });
    await client.start();
    return client;
  };
  const stop = async () => {
    const running = starting;
    starting = undefined;
    await (await running?.catch(() => undefined))?.stop();
  };
  /**
   * One runtime, started on first use. A saved Connection can change where the user signs in, and the runtime only
   * reads that as it starts: so it is started again, once no session is open on it.
   */
  const client = () => {
    if (starting && env.GH_HOST !== startedHost && sessions === 0) void stop().catch(() => {});
    if (!starting) {
      startedHost = env.GH_HOST;
      starting = start().catch((e) => {
        starting = undefined;
        throw e;
      });
    }
    return starting;
  };

  /** Why the login can't be used, if it can't. */
  const signInProblem = async (): Promise<{ problem: string; detail?: string } | undefined> => {
    {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), signInTimeoutMs);
      });
      const check = async () => (await (await client()).getAuthStatus()).isAuthenticated;
      try {
        if (await Promise.race([check(), timeout])) return undefined;
        // The next check starts afresh, so signing in needs no restart.
        await stop();
        return { problem: SIGNED_OUT };
      } catch (e) {
        if (e instanceof SdkMissingError) return { problem: e.message };
        // Not waited for: a runtime that hangs while starting would hold this up too.
        void stop().catch(() => {});
        return { problem: `${SIGNED_OUT} Checking failed`, detail: e instanceof Error ? e.message : String(e) };
      } finally {
        clearTimeout(timer);
      }
    }
  };

  return {
    async status() {
      const problem = await signInProblem();
      if (problem) return { ...problem, models: [] };
      // A list that can't be had leaves the name to be typed.
      const models = await (await client()).listModels().catch(() => []);
      return {
        models: models
          .filter((m) => m.id !== "auto" && m.policy?.state !== "disabled")
          .map(({ id, name }) => ({ id, name })),
      };
    },

    async startSession(request) {
      if (request.model === "auto")
        throw new Error('Copilot model "auto" would let Copilot choose the model: name one instead');
      const pending = client();
      sessions++;
      let counted = true;
      /** Counts the session out, once. */
      const ended = () => {
        if (counted) sessions--;
        counted = false;
      };
      const orEnded = <T>(work: Promise<T>) =>
        work.catch((e: unknown) => {
          ended();
          throw e;
        });
      const runtime = await orEnded(pending);
      /** The reply each tool call was asked for in. */
      const replyOf = new Map<string, string>();
      const transcript = transcriptRecorder();
      /** The earlier messages are put ahead of the first thing the session is sent, and only that. */
      let replayed = false;
      let session: CopilotSessionLike | undefined;
      const stopLoop = () => void session?.abort().catch(() => {});
      /** Ends a session. It is deleted whatever happens: the runtime keeps a session's messages until then. */
      const end = async (ending: CopilotSessionLike, keep = false) => {
        try {
          await ending.disconnect();
        } finally {
          if (!keep) await runtime.deleteSession(ending.sessionId).catch(() => {});
        }
      };
      const openSession = async (summary: boolean) => {
        const config = sessionConfig(request, replyOf, stopLoop, transcript, summary);
        const opened = await (request.resume
          ? runtime.resumeSession(request.resume, config)
          : runtime.createSession(config));
        try {
          // Never switch to another model on a rate limit: that would quietly change the Step's model.
          await opened.rpc.options.update({ continueOnAutoMode: false });
        } catch (e) {
          await end(opened, request.keep).catch(() => {});
          throw e;
        }
        session = opened;
        return opened;
      };
      const summary = await orEnded(summarises(runtime, request.model));
      let open = await orEnded(openSession(summary));
      return {
        transcript: () => transcript.messages(),
        handle: () => open.sessionId,
        async send(messages) {
          transcript.prompts(messages);
          const first = !replayed;
          const prior = first ? (request.priorMessages ?? []) : [];
          replayed = true;
          const prompts = prior.length > 0 ? [replay(prior), ...messages] : messages;
          try {
            return await send(open, request, replyOf, prompts, transcript);
          } catch (e) {
            if (!summary || !(e instanceof SummaryRefusedError)) throw e;
            refusedSummary.add(request.model);
            // Starting afresh would lose what a continued session holds. The model has already answered in that one,
            // so it isn't expected to refuse.
            if (!first || request.resume) throw e;
            await end(open).catch(() => {});
            open = await openSession(false);
            return send(open, request, replyOf, prompts, transcript, e.turnCounted);
          }
        },
        async close() {
          try {
            // Kept for the next Step of a Context Bound, if there is one.
            await end(open, request.keep);
          } finally {
            ended();
          }
        },
      };
    },

    async discard(handle) {
      await (await client()).deleteSession(handle).catch(() => {});
    },

    close: stop,
  };
}

function sessionConfig(
  request: SessionRequest,
  replyOf: Map<string, string>,
  stopLoop: () => void,
  transcript: ReturnType<typeof transcriptRecorder>,
  summary: boolean,
): SessionConfig {
  return {
    clientName: "telemachus",
    model: request.model,
    // Replaces everything the runtime would say, so the prompt matches every other Provider.
    systemMessage: { mode: "replace", content: request.systemPrompt },
    workingDirectory: request.cwd,
    streaming: true,
    // Asks to be shown the reasoning. The effort is left alone, so the model isn't told to reason more or less.
    ...(summary ? { reasoningSummary: "concise" as const } : {}),
    // Only Telemachus's tools: no built-in or MCP tools, instruction files, skills or subagents of Copilot's own.
    availableTools: ["custom:*"],
    skipCustomInstructions: true,
    enableConfigDiscovery: false,
    enableSkills: false,
    includedBuiltinSkills: [],
    includedBuiltinAgents: [],
    tools: request.tools.map((t): Tool => ({
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
      // Telemachus's code does its own refusing, and every tool is offered from the start.
      skipPermission: true,
      defer: "never",
      overridesBuiltInTool: true,
      isTerminal: t.endsStep ?? false,
      async handler(args, invocation) {
        const result = await request.callTool(t.name, args, invocation.toolCallId, replyOf.get(invocation.toolCallId));
        transcript.toolResult(invocation.toolCallId, t.name, result);
        // A terminal tool stops the loop by itself; anything else that ends the Step has to be stopped.
        if (result.endsStep && !t.endsStep) stopLoop();
        return { textResultForLlm: result.text, resultType: result.isError ? "failure" : "success" };
      },
    })),
  };
}

/** The model refused to be asked for a summary of its reasoning, before it said anything. */
class SummaryRefusedError extends Error {
  constructor(
    message: string,
    /** The refused call was already counted as a Turn. */
    readonly turnCounted: boolean,
  ) {
    super(message);
  }
}

const refusesSummary = ({ message, providerErrorParam }: { message: string; providerErrorParam?: string }) =>
  [message, providerErrorParam].some((text) => /reasoning[\W_]*(generate_)?summar/i.test(text ?? ""));

/**
 * Sends the messages and follows the session's events until it is idle. Resolves to the last reply's text.
 * `turnCounted` says that the first Turn is already counted: the messages were sent before, and the call was refused.
 */
function send(
  session: CopilotSessionLike,
  request: SessionRequest,
  replyOf: Map<string, string>,
  messages: UserMessage[],
  transcript: ReturnType<typeof transcriptRecorder>,
  turnCounted = false,
): Promise<string> {
  if (request.signal.aborted) return Promise.resolve("");
  return new Promise((resolve, reject) => {
    let text = "";
    /** The next Turn to start is one that was counted before. */
    let recounted = turnCounted;
    let started = false;
    let replied = false;
    let grace: NodeJS.Timeout | undefined;
    const settle = (error?: unknown) => {
      clearTimeout(grace);
      unsubscribe();
      request.signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(text);
    };
    const abort = () => {
      void session.abort().then(
        () => (grace = setTimeout(settle, ABORT_GRACE_MS).unref()),
        () => settle(),
      );
    };
    const unsubscribe = session.on((event) => {
      // Usage is counted whoever spent it; everything else only for the Step's own agent.
      if (event.type === "assistant.usage") {
        const { inputTokens = 0, outputTokens = 0, copilotUsage } = event.data;
        request.usage({
          inputTokens,
          outputTokens,
          ...(copilotUsage ? { credits: copilotUsage.totalNanoAiu / 1e9 } : {}),
        });
      }
      if (event.agentId) return;
      switch (event.type) {
        // Copilot has no Turn limit of its own: refusing a Turn aborts the signal, and so the session.
        case "assistant.turn_start":
          started = true;
          if (recounted) recounted = false;
          else if (request.turnStarted()) text = "";
          break;
        case "assistant.reasoning_delta":
          request.reasoning(event.data.deltaContent);
          break;
        case "assistant.message_delta":
          request.text(event.data.deltaContent);
          break;
        case "assistant.message": {
          replied = true;
          text += event.data.content;
          request.replyEnded();
          // The reply names its tool calls before any of them runs.
          const calls = event.data.toolRequests ?? [];
          transcript.reply(
            event.data.messageId,
            event.data.content,
            calls.map((c) => ({ id: c.toolCallId, name: c.name, args: c.arguments ?? {} })),
          );
          if (calls.length > 0) {
            const replyId = event.data.messageId;
            for (const call of calls) replyOf.set(call.toolCallId, replyId);
            request.replyCalls(
              replyId,
              calls.map((c) => ({ name: c.name, callId: c.toolCallId, args: c.arguments ?? {} })),
            );
          }
          break;
        }
        case "session.compaction_complete": {
          const { success, preCompactionTokens, postCompactionTokens } = event.data;
          if (!success) break;
          request.compacted({
            ...(preCompactionTokens !== undefined ? { tokensBefore: preCompactionTokens } : {}),
            ...(postCompactionTokens !== undefined ? { tokensAfter: postCompactionTokens } : {}),
          });
          break;
        }
        case "session.error": {
          const { errorType, message } = event.data;
          const limited = errorType === "rate_limit" || errorType === "quota";
          if (limited) settle(new LimitReachedError(message));
          else if (!replied && refusesSummary(event.data)) settle(new SummaryRefusedError(message, started));
          else settle(new Error(message));
          break;
        }
        case "session.idle":
          settle();
      }
    });
    request.signal.addEventListener("abort", abort);
    session.send({ prompt: messages.map((m) => userMessage(m).text).join("\n\n") || BEGIN_MESSAGE }).catch(settle);
  });
}
