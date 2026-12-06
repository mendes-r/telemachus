import type { HostModel } from "./host.js";
import type { Env } from "./providers.js";
import type { Provider } from "./workflow-schema.js";

/** How long a model list call may take before the field falls back to a typed name. */
export const MODEL_LIST_TIMEOUT_MS = 5_000;

interface Lister {
  url: (env: Env) => string;
  headers: (env: Env) => Record<string, string>;
  models: (body: any) => HostModel[];
}

const byName = (a: HostModel, b: HostModel) => a.name.localeCompare(b.name);

/** The API Providers that report their models. Azure has deployment names, not a key-only list, so it has none. */
const LISTERS: Partial<Record<Provider, Lister>> = {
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
};

/**
 * The models an API Provider reports, from its own list endpoint using the key in `env`. Generates nothing and costs
 * nothing. Resolves to no models for a Provider without a list; throws, with a message safe to show, when the call
 * fails or runs out of time. The key is only ever sent to the Provider.
 */
export async function listApiModels(
  provider: Provider,
  env: Env,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<HostModel[]> {
  const lister = LISTERS[provider];
  if (!lister) return [];
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetchFn(lister.url(env), { headers: lister.headers(env), signal });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    return lister.models(await res.json());
  } catch (e) {
    throw new Error(
      signal.aborted ? `The ${provider} model list took too long` : `The ${provider} model list could not be fetched`,
      {
        cause: e,
      },
    );
  }
}
