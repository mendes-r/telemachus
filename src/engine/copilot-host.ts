/**
 * The Copilot Provider: the Copilot SDK runs the model loop, and nothing else. The session is locked down so it adds
 * nothing to what the Step declared (ADR 0006).
 */
import type { CopilotClientOptions, SessionConfig, SessionEvent, Tool } from "@github/copilot-sdk";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { BEGIN_MESSAGE, LimitReachedError, type HostAdapter, type SessionRequest } from "./host.js";
import type { Env } from "./providers.js";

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
  listModels(): Promise<{ id: string; name: string; policy?: { state: string } }[]>;
  createSession(config: SessionConfig): Promise<CopilotSessionLike>;
  deleteSession(sessionId: string): Promise<void>;
}

export interface CopilotHostOptions {
  createClient?: (options: CopilotClientOptions) => CopilotClientLike | Promise<CopilotClientLike>;
  /** The token `gh` is signed in with, if any. */
  ghToken?: (env: Env) => Promise<string | undefined>;
  /** Where the runtime keeps its state, apart from the user's own `~/.copilot` and its settings. */
  baseDirectory?: string;
}

const SIGNED_OUT = "Copilot is not signed in. Run `gh auth login`, or sign in to Copilot with `copilot login`.";

/** Environment keys that would sign in as someone else, point the runtime elsewhere or change the model. */
const OVERRIDES = /^(COPILOT_(GITHUB_TOKEN|SDK_AUTH_TOKEN|HOME|MODEL|ALLOW_ALL|PROVIDER_.*)|GH_TOKEN|GITHUB_TOKEN)$/i;

const runtimeEnv = (env: Env): Env => Object.fromEntries(Object.entries(env).filter(([k]) => !OVERRIDES.test(k)));

async function ghAuthToken(env: Env): Promise<string | undefined> {
  try {
    const { stdout } = await promisify(execFile)("gh", ["auth", "token"], { env: env as NodeJS.ProcessEnv });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

async function sdkClient(options: CopilotClientOptions): Promise<CopilotClientLike> {
  // Loaded on first use: the SDK brings a native runtime that API Providers never need.
  const { CopilotClient } = await import("@github/copilot-sdk");
  return new CopilotClient(options) as unknown as CopilotClientLike;
}

/** How long an aborted session gets to report that it is idle. */
const ABORT_GRACE_MS = 5000;

export function createCopilotHost(options: CopilotHostOptions = {}): HostAdapter {
  const createClient = options.createClient ?? sdkClient;
  const ghToken = options.ghToken ?? ghAuthToken;
  const baseDirectory = options.baseDirectory ?? join(homedir(), ".telemachus", "copilot");
  let starting: Promise<CopilotClientLike> | undefined;

  const start = async (env: Env) => {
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
  /** One runtime for the life of the engine, started on first use. */
  const clientFor = (env: Env) =>
    (starting ??= start(env).catch((e) => {
      starting = undefined;
      throw e;
    }));
  const stop = async () => {
    const running = starting;
    starting = undefined;
    await (await running?.catch(() => undefined))?.stop();
  };

  return {
    async signInProblem(env) {
      const client = await clientFor(env);
      if ((await client.getAuthStatus()).isAuthenticated) return undefined;
      // The next check starts afresh, so signing in needs no restart.
      await stop();
      return SIGNED_OUT;
    },

    async listModels(env) {
      const models = await (await clientFor(env)).listModels();
      return models
        .filter((m) => m.id !== "auto" && m.policy?.state !== "disabled")
        .map(({ id, name }) => ({ id, name }));
    },

    async startSession(request) {
      if (request.model === "auto")
        throw new Error('Copilot model "auto" would let Copilot choose the model: name one instead');
      const client = await clientFor(request.env);
      let session: CopilotSessionLike | undefined;
      session = await client.createSession(sessionConfig(request, () => void session?.abort().catch(() => {})));
      const open = session;
      const close = async () => {
        await open.disconnect();
        await client.deleteSession(open.sessionId).catch(() => {});
      };
      try {
        // Never switch to another model on a rate limit: that would quietly change the Step's model.
        await open.rpc.options.update({ continueOnAutoMode: false });
      } catch (e) {
        await close().catch(() => {});
        throw e;
      }
      return { send: (messages) => send(open, request, messages), close };
    },

    close: stop,
  };
}

function sessionConfig(request: SessionRequest, stopLoop: () => void): SessionConfig {
  return {
    clientName: "telemachus",
    model: request.model,
    // Replaces everything the runtime would say, so the prompt matches every other Provider.
    systemMessage: { mode: "replace", content: request.systemPrompt },
    workingDirectory: request.cwd,
    streaming: true,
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
        const result = await request.callTool(t.name, args, invocation.toolCallId);
        // A terminal tool stops the loop by itself; anything else that ends the Step has to be stopped.
        if (result.endsStep && !t.endsStep) stopLoop();
        return { textResultForLlm: result.text, resultType: result.isError ? "failure" : "success" };
      },
    })),
  };
}

/** Sends the messages and follows the session's events until it is idle. Resolves to the last reply's text. */
function send(session: CopilotSessionLike, request: SessionRequest, messages: string[]): Promise<string> {
  if (request.signal.aborted) return Promise.resolve("");
  return new Promise((resolve, reject) => {
    let text = "";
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
          if (request.turnStarted()) text = "";
          break;
        case "assistant.message_delta":
          request.text(event.data.deltaContent);
          break;
        case "assistant.message":
          text += event.data.content;
          request.replyEnded();
          break;
        case "session.error": {
          const { errorType, message } = event.data;
          const limited = errorType === "rate_limit" || errorType === "quota";
          settle(limited ? new LimitReachedError(message) : new Error(message));
          break;
        }
        case "session.idle":
          settle();
      }
    });
    request.signal.addEventListener("abort", abort);
    session.send({ prompt: messages.join("\n\n") || BEGIN_MESSAGE }).catch(settle);
  });
}
