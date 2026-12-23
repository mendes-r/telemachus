import type { CopilotClientLike, CopilotSessionLike } from "../../src/engine/copilot-host.js";

type Emit = (type: string, data?: Record<string, unknown>, extra?: Record<string, unknown>) => void;

/** What the fake runtime does with one prompt: emit events and call the session's tools. */
export type Script = (run: {
  emit: Emit;
  call(name: string, args?: unknown): Promise<unknown>;
  aborted(): boolean;
}) => Promise<void> | void;

/** One ordinary Turn that replies with `text` and goes idle. */
export const reply =
  (text: string, usage: Record<string, unknown> = {}): Script =>
  ({ emit }) => {
    emit("assistant.turn_start", { turnId: "t" });
    emit("assistant.message_delta", { deltaContent: text, messageId: "m" });
    emit("assistant.message", { content: text, messageId: "m" });
    emit("assistant.usage", { model: "gpt", ...usage });
    emit("assistant.turn_end", { turnId: "t" });
    emit("session.idle");
  };

/** Stands in for `CopilotClient`: records how it was configured and plays one script per prompt. */
export function fakeCopilot(
  scripts: Script[] = [],
  { authenticated = true, disconnectFails = false, resumeFails = false } = {},
) {
  const fake = {
    options: [] as Record<string, any>[],
    sessions: [] as {
      config: Record<string, any>;
      prompts: string[];
      /** What each prompt had attached. */
      attachments: unknown[];
      updates: unknown[];
      results: unknown[];
      aborts: number;
      disconnected: boolean;
      /** The files the session had when it was opened. Each session leaves one, as the runtime does. */
      foundFiles: string[];
    }[],
    deleted: [] as string[],
    /** The ids of the sessions that were resumed. */
    resumed: [] as string[],
    authChecks: 0,
    stopped: 0,
    models: [] as {
      id: string;
      name: string;
      policy?: { state: string };
      capabilities?: { supports: { reasoningEffort: boolean; vision?: boolean } };
    }[],
    /** Whether the runtime fails to say which models there are. */
    modelsFail: false,
    createClient(options: object): CopilotClientLike {
      fake.options.push(options as Record<string, any>);
      return {
        start: async () => {},
        stop: async () => (fake.stopped++, []),
        getAuthStatus: async () => (fake.authChecks++, { isAuthenticated: authenticated }),
        listModels: async () => {
          if (fake.modelsFail) throw new Error("the model list can't be had");
          return fake.models;
        },
        deleteSession: async (id) => void fake.deleted.push(id),
        resumeSession: async (id, config) => {
          if (resumeFails) throw new Error(`Session not found: ${id}`);
          fake.resumed.push(id);
          return open(config, id);
        },
        createSession: async (config) => open(config),
      };
      async function open(config: unknown, resumeId?: string): Promise<CopilotSessionLike> {
        {
          const record = {
            config: config as unknown as Record<string, any>,
            prompts: [] as string[],
            attachments: [] as unknown[],
            updates: [] as unknown[],
            results: [] as unknown[],
            aborts: 0,
            disconnected: false,
            foundFiles: [] as string[],
          };
          fake.sessions.push(record);
          const sessionId = resumeId ?? `s${fake.sessions.length}`;
          const files = record.config.createSessionFsProvider?.({ sessionId });
          if (files) {
            if (await files.exists("/session-state")) record.foundFiles = await files.readdir("/session-state");
            await files.appendFile("/session-state/events.jsonl", "{}\n");
          }
          const handlers: ((event: any) => void)[] = [];
          const emit: Emit = (type, data = {}, extra = {}) => [...handlers].forEach((h) => h({ type, data, ...extra }));
          let aborted = false;
          return {
            sessionId,
            rpc: { options: { update: async (u) => void record.updates.push(u) } },
            on(handler) {
              handlers.push(handler);
              return () => void handlers.splice(handlers.indexOf(handler), 1);
            },
            async send({ prompt, attachments }) {
              record.prompts.push(prompt);
              record.attachments.push(attachments);
              const script = scripts.shift();
              if (!script) throw new Error("fakeCopilot: script exhausted");
              const call = async (name: string, args: unknown = {}) => {
                const tool = record.config.tools.find((t: { name: string }) => t.name === name);
                const result = await tool.handler(args, { toolCallId: `c${record.results.length}`, toolName: name });
                record.results.push(result);
                return result;
              };
              setImmediate(() => void script({ emit, call, aborted: () => aborted }));
              return "message-id";
            },
            async abort() {
              record.aborts++;
              aborted = true;
              setImmediate(() => emit("session.idle", { aborted: true }));
            },
            disconnect: async () => {
              record.disconnected = true;
              if (disconnectFails) throw new Error("the runtime is gone");
            },
          };
        }
      }
    },
  };
  return fake;
}
