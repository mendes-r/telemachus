import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatOllama } from "@langchain/ollama";
import { AzureChatOpenAI, ChatOpenAI } from "@langchain/openai";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Provider } from "./workflow-schema.js";

export type Env = Record<string, string | undefined>;
export interface ModelSpec {
  provider: string;
  model: string;
}

/** The environment variables a provider needs before a Step can use it. Ollama is local and needs none. */
const REQUIRED_ENV: Record<Provider, string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  "azure-openai": ["AZURE_OPENAI_API_KEY"],
  ollama: [],
  // A subscription Provider signs in with the user's own login, not a key.
  "claude-code": [],
  copilot: [],
};

export function missingEnv(provider: string, env: Env): string[] {
  return (REQUIRED_ENV[provider as Provider] ?? []).filter((name) => !env[name]);
}

/** process.env layered over the Workspace's `.env` file. Secrets are only ever read, never written. */
export function loadWorkspaceEnv(workspaceDir: string, base: Env = process.env): Env {
  const file = join(workspaceDir, ".env");
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return { ...fromFile, ...base };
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
      return new ChatOllama({ model: spec.model, baseUrl: env.OLLAMA_BASE_URL });
    default:
      throw new Error(`Unknown model provider "${spec.provider}"`);
  }
}
