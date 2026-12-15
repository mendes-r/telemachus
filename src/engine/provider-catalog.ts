import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { chatModelHost, type ChatModelHostOptions } from "./chat-model-host.js";
import { CONNECTION_VALUES, fixedEnvironment, type ValueSource } from "./connections.js";
import type { HostAdapter, HostModel, HostStatus } from "./host.js";
import { costUsd, type Pricing } from "./measurements.js";
import type { Env, ModelSpec } from "./providers.js";
import { problemText } from "./validation.js";
import { PROVIDERS, type Provider, type SubscriptionProvider } from "./workflow-schema.js";

/** How long an API Provider's model list may take before the field falls back to a typed name. */
export const MODEL_LIST_TIMEOUT_MS = 5_000;
/** How long a host may take to say who is signed in and what it offers. */
export const STATUS_TIMEOUT_MS = 30_000;
/** How long a status or the Provider list is trusted: Workflows are validated on every list, save and start. */
const CACHE_TTL_MS = 30_000;

/** One value a Provider reads from the environment, and whether it was found. Never the value itself. */
export interface ProviderValue {
  name: string;
  /** A key or token. The others are what a Connection may hold. */
  secret: boolean;
  /** Where it was found; absent when it is not set. */
  source?: ValueSource;
}

/** One Provider Telemachus supports, as the editor's picker shows it. */
export interface ProviderInfo {
  id: Provider;
  /** The picker's text, e.g. `openai · API`. It comes from here so a new Provider needs no UI change. */
  label: string;
  kind: "api" | "subscription";
  /** False when the Provider can't be used yet: no key in the Workspace, not signed in. */
  usable: boolean;
  /** Why it can't be used, naming the fix. */
  problem?: string;
  /** The Provider's models; empty for one with no list (Azure) and when the list can't be had. */
  models: HostModel[];
  /** Why the list of models is empty though the Provider is usable: the call failed or ran out of time. */
  modelsProblem?: string;
  /** The keys, tokens and Connection values the Provider reads. A subscription login needs none of them. */
  values: ProviderValue[];
}

/** Why something can't be used, for a person to read: the problem with what a host said of it. Undefined when it can. */
export const usabilityText = ({ problem, detail }: Usability): string | undefined =>
  problem && problemText({ message: problem, detail });

export interface Usability {
  usable: boolean;
  /** Why it can't be used, naming the fix. */
  problem?: string;
  /** What a host's runtime said about it; see `HostStatus`. */
  detail?: string;
  /** The environment variables an API Provider lacks, when that is why. */
  missing?: string[];
}

/** What a Step or judge used, as the host or the chat model reported it. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd?: number;
  credits?: number;
}

/** Usage as cost, in the one unit the Provider charges in: the other two are zero. */
export interface Cost {
  /** Money, from the pricing. */
  costUsd: number;
  /** A subscription host's API-equivalent estimate. Not money charged. */
  estimatedCostUsd: number;
  credits: number;
}

export interface ProviderCatalog {
  /** Every supported Provider, cached for about 30 seconds unless `fresh`. Never calls a model. */
  list(options?: { fresh?: boolean }): Promise<ProviderInfo[]>;
  /**
   * Whether a Step may use the Provider now, and why not. The one answer for both kinds. A cached "no" is asked again,
   * afresh, when `recheck`: for the moment someone acts on it, so signing in needs no restart and no wait.
   */
  usability(provider: string, options?: { fresh?: boolean; recheck?: boolean }): Promise<Usability>;
  /**
   * Whether a Model Profile may be used now: its Provider is usable and, for a Provider whose model list is the whole
   * of what it offers (Ollama, Copilot), the model is on it. Other lists leave out aliases that work. The answer
   * for validation, Runs and the Model Profile list, which are served from the cache.
   */
  modelUsability(spec: ModelSpec, options?: { fresh?: boolean }): Promise<Usability>;
  /** The environment variables an API Provider lacks. Reads the environment only: never asks a host. */
  missingKeys(provider: string): string[];
  /**
   * What runs a Step on the Provider. Throws when the Provider has no host. With `langSmith: false`,
   * LangChain does not trace an API Provider's calls even when the shell asks it to.
   */
  adapterFor(spec: ModelSpec, options?: ChatModelHostOptions): HostAdapter;
  costOf(spec: ModelSpec, usage: Usage): Cost;
  /** Whether `costOf` gives this model's spend in USD: not for Copilot's credits, nor a model without a price. */
  countsInUsd(spec: ModelSpec): boolean;
  /** Drops what is cached, because the environment changed. */
  forget(): void;
}

export interface ProviderCatalogOptions {
  env: Env;
  /** Where a value of `env` comes from. Without it, every set value is the shell's. */
  sourceOf?: (name: string) => ValueSource | undefined;
  hosts?: Partial<Record<SubscriptionProvider, HostAdapter>>;
  chatModelFactory(spec: ModelSpec): BaseChatModel;
  pricing?: Pricing;
  /** Used for the API Providers' model lists. Defaults to the global fetch. */
  fetch?: typeof fetch;
  modelListTimeoutMs?: number;
  statusTimeoutMs?: number;
}

interface Lister {
  url: (env: Env) => string;
  headers: (env: Env) => Record<string, string>;
  models: (body: any) => HostModel[];
}

const byName = (a: HostModel, b: HostModel) => a.name.localeCompare(b.name);

const LISTERS = {
  anthropic: {
    url: () => "https://api.anthropic.com/v1/models?limit=1000",
    headers: (env) => ({ "x-api-key": env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" }),
    models: (body) =>
      (body.data ?? []).map((m: { id: string; display_name?: string }) => ({ id: m.id, name: m.display_name ?? m.id })),
  },
  openai: {
    url: () => "https://api.openai.com/v1/models",
    headers: (env) => ({ Authorization: `Bearer ${env.OPENAI_API_KEY ?? ""}` }),
    models: (body) => (body.data ?? []).map((m: { id: string }) => ({ id: m.id, name: m.id })).sort(byName),
  },
  ollama: {
    url: (env) => `${(env.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/+$/, "")}/api/tags`,
    headers: () => ({}),
    models: (body) => (body.models ?? []).map((m: { name: string }) => ({ id: m.name, name: m.name })).sort(byName),
  },
} satisfies Partial<Record<Provider, Lister>>;

/** The facts about one Provider. Adding a Provider means adding one entry here (and its name to the schema). */
type Entry =
  | {
      kind: "api";
      /** Environment variables needed before a Step can use it. Ollama is local and needs none. */
      requiredEnv: string[];
      /** How it lists its models. Azure has deployment names, not a key-only list, so it has none. */
      lister?: Lister;
      /** Its list holds every model it can run, so one that is not on it can't be used. */
      listsAll?: boolean;
    }
  | {
      kind: "subscription";
      listsAll?: boolean;
      /** The unit it reports its spend in. */
      cost: "estimated-usd" | "credits";
      /** A token it signs in with when set, instead of the stored login. */
      token: string;
    };

const ENTRIES: Record<Provider, Entry> = {
  anthropic: { kind: "api", requiredEnv: ["ANTHROPIC_API_KEY"], lister: LISTERS.anthropic },
  openai: { kind: "api", requiredEnv: ["OPENAI_API_KEY"], lister: LISTERS.openai },
  "azure-openai": { kind: "api", requiredEnv: ["AZURE_OPENAI_API_KEY"] },
  ollama: { kind: "api", requiredEnv: [], lister: LISTERS.ollama, listsAll: true },
  "claude-code": { kind: "subscription", cost: "estimated-usd", token: "CLAUDE_CODE_OAUTH_TOKEN" },
  copilot: { kind: "subscription", cost: "credits", token: "COPILOT_GITHUB_TOKEN", listsAll: true },
};

/** Remembers `make()` per key for `CACHE_TTL_MS`; `fresh` always recomputes. */
function ttlCache<T>() {
  const entries = new Map<string, { at: number; value: T }>();
  const get = (key: string, fresh: boolean, make: () => T): T => {
    let entry = entries.get(key);
    if (fresh || !entry || Date.now() - entry.at > CACHE_TTL_MS)
      entries.set(key, (entry = { at: Date.now(), value: make() }));
    return entry.value;
  };
  return Object.assign(get, { clear: () => entries.clear() });
}

export function createProviderCatalog(options: ProviderCatalogOptions): ProviderCatalog {
  const { env, hosts = {}, pricing = {} } = options;
  const fetchFn = options.fetch ?? fetch;
  const entryOf = (provider: string): Entry | undefined => ENTRIES[provider as Provider];
  const missingEnv = (entry: Entry & { kind: "api" }) => entry.requiredEnv.filter((name) => !env[name]);

  const sourceOf = options.sourceOf ?? fixedEnvironment(env).sourceOf;
  const valuesOf = (id: Provider, entry: Entry): ProviderValue[] => {
    const secrets = entry.kind === "api" ? entry.requiredEnv : [entry.token];
    const connection: string[] = (CONNECTION_VALUES as Partial<Record<Provider, string[]>>)[id] ?? [];
    return [...secrets, ...connection].map((name) => {
      const source = sourceOf(name);
      return { name, secret: secrets.includes(name), ...(source ? { source } : {}) };
    });
  };

  const statuses = ttlCache<Promise<HostStatus>>();
  /** What a host says, or one problem when it can't say in time. Asking may start the host's runtime. */
  const hostStatus = (provider: SubscriptionProvider, host: HostAdapter, fresh: boolean) =>
    statuses(provider, fresh, async (): Promise<HostStatus> => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), options.statusTimeoutMs ?? STATUS_TIMEOUT_MS);
      });
      try {
        return (await Promise.race([host.status?.() ?? { models: [] }, timeout])) ?? { models: [] };
      } catch {
        return { problem: `Could not check whether ${provider} is signed in`, models: [] };
      } finally {
        clearTimeout(timer);
      }
    });

  const usabilityOf = async (provider: string, fresh: boolean): Promise<Usability> => {
    const entry = entryOf(provider);
    if (!entry) return { usable: false, problem: `Provider "${provider}" is not supported` };
    if (entry.kind === "api") {
      const missing = missingEnv(entry);
      return missing.length
        ? {
            usable: false,
            problem: `Set ${missing.join(", ")} in the environment or the Workspace's .env file${provider === "anthropic" ? ", or use claude-code to run on a Claude subscription" : ""}`,
            missing,
          }
        : { usable: true };
    }
    const sub = provider as SubscriptionProvider; // the entry says it is a subscription Provider
    const host = hosts[sub];
    if (!host) return { usable: false, problem: `Provider "${provider}" is not available yet` };
    const { problem, detail } = await hostStatus(sub, host, fresh);
    return problem ? { usable: false, problem, ...(detail ? { detail } : {}) } : { usable: true };
  };

  const listApiModels = async (provider: Provider, lister: Lister): Promise<HostModel[]> => {
    const signal = AbortSignal.timeout(options.modelListTimeoutMs ?? MODEL_LIST_TIMEOUT_MS);
    try {
      const res = await fetchFn(lister.url(env), { headers: lister.headers(env), signal });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      return lister.models(await res.json());
    } catch (e) {
      throw new Error(
        signal.aborted ? `The ${provider} model list took too long` : `The ${provider} model list could not be fetched`,
        { cause: e },
      );
    }
  };

  const infoOf = async (id: Provider, fresh: boolean): Promise<ProviderInfo> => {
    const entry = ENTRIES[id];
    const base = {
      id,
      kind: entry.kind,
      label: entry.kind === "api" ? `${id} · API` : `${id} · subscription (SDK)`,
      values: valuesOf(id, entry),
    };
    const usability = await usabilityOf(id, fresh);
    if (!usability.usable) {
      return { ...base, usable: false, problem: usabilityText(usability), models: [] };
    }
    if (entry.kind === "subscription") {
      const sub = id as SubscriptionProvider; // the entry says it is a subscription Provider
      // Already asked, for the usability above.
      return { ...base, usable: true, models: (await hostStatus(sub, hosts[sub]!, false)).models };
    }
    if (!entry.lister) return { ...base, usable: true, models: [] };
    try {
      return { ...base, usable: true, models: await listApiModels(id, entry.lister) };
    } catch (e) {
      return { ...base, usable: true, models: [], modelsProblem: `${(e as Error).message}.` };
    }
  };

  const listCache = ttlCache<Promise<ProviderInfo[]>>();
  const apiModels = ttlCache<Promise<HostModel[]>>();

  const modelUsabilityOf = async ({ provider, model }: ModelSpec, fresh: boolean): Promise<Usability> => {
    const usability = await usabilityOf(provider, fresh);
    const entry = entryOf(provider);
    if (!usability.usable || !entry?.listsAll) return usability;
    const sub = provider as SubscriptionProvider;
    // A list that can't be had rules nothing out.
    const models =
      entry.kind === "subscription"
        ? (await hostStatus(sub, hosts[sub]!, false)).models
        : await apiModels(provider, fresh, () => listApiModels(provider as Provider, entry.lister!).catch(() => []));
    // Ollama reads a name without a tag as its `latest`.
    const offered = models.length === 0 || models.some((m) => m.id === model || m.id === `${model}:latest`);
    return offered ? usability : { usable: false, problem: `${provider} does not offer the model "${model}"` };
  };

  return {
    list(opts = {}) {
      const fresh = opts.fresh ?? false;
      return listCache("all", fresh, () => Promise.all(PROVIDERS.map((id) => infoOf(id, fresh))));
    },
    async usability(provider, opts = {}) {
      const answer = await usabilityOf(provider, opts.fresh ?? false);
      return answer.usable || !opts.recheck || opts.fresh ? answer : usabilityOf(provider, true);
    },
    modelUsability: (spec, opts = {}) => modelUsabilityOf(spec, opts.fresh ?? false),
    missingKeys(provider) {
      const entry = entryOf(provider);
      return entry?.kind === "api" ? missingEnv(entry) : [];
    },
    adapterFor(spec, hostOptions) {
      const entry = entryOf(spec.provider);
      if (entry?.kind === "api") return chatModelHost(options.chatModelFactory(spec), hostOptions);
      const host = hosts[spec.provider as SubscriptionProvider];
      if (!host) throw new Error(`Provider "${spec.provider}" is not available`);
      return host;
    },
    forget() {
      statuses.clear();
      listCache.clear();
      apiModels.clear();
    },
    countsInUsd(spec) {
      const entry = entryOf(spec.provider);
      return entry?.kind === "subscription" ? entry.cost === "estimated-usd" : !!pricing[spec.model];
    },
    costOf(spec, usage) {
      const entry = entryOf(spec.provider);
      const cost: Cost = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
      if (entry?.kind === "subscription") {
        if (entry.cost === "estimated-usd") cost.estimatedCostUsd = usage.estimatedCostUsd ?? 0;
        else cost.credits = usage.credits ?? 0;
      } else {
        cost.costUsd = costUsd(pricing[spec.model], usage.inputTokens, usage.outputTokens);
      }
      return cost;
    },
  };
}
