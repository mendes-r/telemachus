import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatOllama } from "@langchain/ollama";
import { AzureChatOpenAI, ChatOpenAI } from "@langchain/openai";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

export type Env = Record<string, string | undefined>;
export interface ModelSpec {
  provider: string;
  model: string;
}

/** process.env layered over the Workspace's `.env` file. Secrets are only ever read, never written. */
export function loadWorkspaceEnv(workspaceDir: string, base: Env = process.env): Env {
  const file = join(workspaceDir, ".env");
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return { ...fromFile, ...base };
}

/**
 * Ollama's client looks at a call's signal only when the next chunk arrives, so a call stopped while the model is
 * silent (loading, or thinking) would stay open. Here the HTTP request itself is aborted with the signal. One call at
 * a time per model: each Step, judge or question to the Guide is given a model of its own.
 */
function stoppableOllama(fields: { model: string; baseUrl?: string }): BaseChatModel {
  let call: AbortSignal | undefined;
  class StoppableChatOllama extends ChatOllama {
    override _streamResponseChunks(...args: Parameters<ChatOllama["_streamResponseChunks"]>) {
      call = args[1].signal;
      return super._streamResponseChunks(...args);
    }
  }
  return new StoppableChatOllama({
    ...fields,
    fetch: (input, init) => {
      const signals = [init?.signal, call].filter((s) => s != null);
      return fetch(input, signals.length ? { ...init, signal: AbortSignal.any(signals) } : init);
    },
  });
}

/** Builds the real chat model for a Step. Keys come from `env`. */
export function createChatModel(spec: ModelSpec, env: Env): BaseChatModel {
  switch (spec.provider) {
    case "anthropic":
      return new ChatAnthropic({ model: spec.model, apiKey: env.ANTHROPIC_API_KEY });
    case "openai":
      return new ChatOpenAI({ model: spec.model, apiKey: env.OPENAI_API_KEY });
    case "azure-openai":
      return new AzureChatOpenAI({
        model: spec.model,
        azureOpenAIApiKey: env.AZURE_OPENAI_API_KEY,
        azureOpenAIApiDeploymentName: spec.model,
        azureOpenAIApiInstanceName: env.AZURE_OPENAI_API_INSTANCE_NAME,
        azureOpenAIApiVersion: env.AZURE_OPENAI_API_VERSION,
      });
    case "ollama":
      return stoppableOllama({ model: spec.model, baseUrl: env.OLLAMA_BASE_URL });
    default:
      throw new Error(`Unknown model provider "${spec.provider}"`);
  }
}
