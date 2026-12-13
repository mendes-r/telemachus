import { describe, expect, it, vi } from "vitest";
import type { HostAdapter, HostStatus } from "../../src/engine/index.js";
import { createProviderCatalog } from "../../src/engine/provider-catalog.js";
import { FakeHost } from "../support/fake-host.js";

const models = [{ id: "m-1", name: "Model One" }];

/** A host that reports `status` and counts how often it was asked. */
function hostWith(status: () => Promise<HostStatus>) {
  const host = Object.assign(new FakeHost([]), { status: vi.fn(status) });
  return host as FakeHost & HostAdapter & { status: ReturnType<typeof vi.fn> };
}

function catalogWith(
  options: {
    env?: Record<string, string>;
    hosts?: Record<string, HostAdapter>;
    fetch?: typeof fetch;
    modelListTimeoutMs?: number;
    statusTimeoutMs?: number;
    pricing?: Record<string, { inputPerMTok: number; outputPerMTok: number }>;
  } = {},
) {
  return createProviderCatalog({
    env: options.env ?? {},
    hosts: options.hosts ?? {},
    chatModelFactory: () => {
      throw new Error("no model is called");
    },
    pricing: options.pricing ?? {},
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.modelListTimeoutMs ? { modelListTimeoutMs: options.modelListTimeoutMs } : {}),
    ...(options.statusTimeoutMs ? { statusTimeoutMs: options.statusTimeoutMs } : {}),
  });
}

const fetchOf = (lists: Record<string, unknown>, calls: { url: string; key?: string }[] = []) =>
  (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, key: headers["x-api-key"] ?? headers.Authorization });
    const body = lists[new URL(url).host];
    return body ? Response.json(body) : new Response("no", { status: 500 });
  }) as unknown as typeof fetch;

describe("missingKeys", () => {
  it("names the keys an API Provider lacks and never asks a host", () => {
    let asked = 0;
    const host = hostWith(async () => (asked++, { models: [] }));
    const catalog = catalogWith({ hosts: { "claude-code": host }, env: { OPENAI_API_KEY: "k" } });
    expect(catalog.missingKeys("anthropic")).toEqual(["ANTHROPIC_API_KEY"]);
    expect(catalog.missingKeys("openai")).toEqual([]);
    expect(catalog.missingKeys("claude-code")).toEqual([]);
    expect(asked).toBe(0);
  });
});

describe("usability", () => {
  it("names the missing key of an API Provider, and every missing key", async () => {
    const catalog = catalogWith({ env: {} });
    expect(await catalog.usability("anthropic")).toEqual({
      usable: false,
      problem:
        "Set ANTHROPIC_API_KEY in the environment or the Workspace's .env file, or use claude-code to run on a Claude subscription",
      missing: ["ANTHROPIC_API_KEY"],
    });
  });

  it("is usable with the key, and Ollama needs none", async () => {
    const catalog = catalogWith({ env: { OPENAI_API_KEY: "k" } });
    expect(await catalog.usability("openai")).toEqual({ usable: true });
    expect(await catalog.usability("ollama")).toEqual({ usable: true });
  });

  it("gives a Subscription Provider without a host as not available", async () => {
    expect(await catalogWith().usability("copilot")).toEqual({
      usable: false,
      problem: 'Provider "copilot" is not available yet',
    });
  });

  it("gives a Subscription Provider the host's sign-in problem, and usable when it has none", async () => {
    const signedOut = hostWith(async () => ({ problem: "Sign in first.", models: [] }));
    const signedIn = hostWith(async () => ({ models }));
    const catalog = catalogWith({ hosts: { copilot: signedOut, "claude-code": signedIn } });
    expect(await catalog.usability("copilot")).toEqual({ usable: false, problem: "Sign in first." });
    expect(await catalog.usability("claude-code")).toEqual({ usable: true });
  });

  it("asks again, afresh, about a cached 'no' only when asked to recheck", async () => {
    let signedIn = false;
    const host = hostWith(async () => (signedIn ? { models } : { problem: "Sign in first.", models: [] }));
    const catalog = catalogWith({ hosts: { copilot: host } });
    expect((await catalog.usability("copilot")).usable).toBe(false);
    signedIn = true;
    expect((await catalog.usability("copilot")).usable).toBe(false);
    expect((await catalog.usability("copilot", { recheck: true })).usable).toBe(true);
  });

  it("treats a host without a status as usable with no models", async () => {
    const catalog = catalogWith({ hosts: { copilot: new FakeHost([]) } });
    expect(await catalog.usability("copilot")).toEqual({ usable: true });
  });

  it("says one thing, without the host's raw error, when the status could not be checked", async () => {
    const host = hostWith(async () => {
      throw new Error("token sk-leak at /home/me");
    });
    const result = await catalogWith({ hosts: { copilot: host } }).usability("copilot");
    expect(result.usable).toBe(false);
    expect(result.problem).toBe("Could not check whether copilot is signed in");
    expect(JSON.stringify(result)).not.toMatch(/sk-leak|\/home\/me/);
  });

  it("gives up on a status that never answers, with the same wording", async () => {
    const host = hostWith(() => new Promise<never>(() => {}));
    const result = await catalogWith({ hosts: { copilot: host }, statusTimeoutMs: 20 }).usability("copilot");
    expect(result).toEqual({ usable: false, problem: "Could not check whether copilot is signed in" });
  });
});

describe("list", () => {
  it("has every supported Provider in order with its kind and label", async () => {
    const list = await catalogWith().list();
    expect(list.map((p) => [p.id, p.kind, p.label])).toEqual([
      ["anthropic", "api", "anthropic · API"],
      ["openai", "api", "openai · API"],
      ["azure-openai", "api", "azure-openai · API"],
      ["ollama", "api", "ollama · API"],
      ["claude-code", "subscription", "claude-code · subscription (SDK)"],
      ["copilot", "subscription", "copilot · subscription (SDK)"],
    ]);
  });

  it("lists the models of the API Providers with their keys, and calls nothing for one that is unusable", async () => {
    const calls: { url: string; key?: string }[] = [];
    const fetch = fetchOf(
      {
        "api.openai.com": { data: [{ id: "gpt-b" }, { id: "gpt-a" }] },
        "ollama.test:11434": { models: [{ name: "llama3:8b" }] },
      },
      calls,
    );
    const catalog = catalogWith({
      env: { OPENAI_API_KEY: "sk-secret", AZURE_OPENAI_API_KEY: "k", OLLAMA_BASE_URL: "http://ollama.test:11434" },
      fetch,
    });
    const all = Object.fromEntries((await catalog.list()).map((p) => [p.id, p]));
    expect(all.openai.models.map((m) => m.id)).toEqual(["gpt-a", "gpt-b"]);
    expect(all.ollama.models).toEqual([{ id: "llama3:8b", name: "llama3:8b" }]);
    expect(all["azure-openai"]).toMatchObject({ usable: true, models: [] });
    expect(all.anthropic).toMatchObject({ usable: false, models: [] });
    expect(calls.map((c) => new URL(c.url).host).sort()).toEqual(["api.openai.com", "ollama.test:11434"]);
    expect(calls.find((c) => c.url.includes("openai"))?.key).toBe("Bearer sk-secret");
  });

  it("keeps an API Provider usable with a short models problem when its list fails or runs out of time", async () => {
    const hang = ((_: string, init?: RequestInit) =>
      new Promise<Response>((_res, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      )) as unknown as typeof fetch;
    const catalog = catalogWith({ env: { OPENAI_API_KEY: "k" }, fetch: hang, modelListTimeoutMs: 20 });
    const openai = (await catalog.list()).find((p) => p.id === "openai")!;
    expect(openai).toMatchObject({ usable: true, models: [] });
    expect(openai.modelsProblem).toMatch(/openai.*too long/i);
    const broken = catalogWith({ env: { OPENAI_API_KEY: "k" }, fetch: fetchOf({}) });
    expect((await broken.list()).find((p) => p.id === "openai")!.modelsProblem).toMatch(/openai/);
  });

  it("lists a signed-in Subscription Provider's models, and none for a signed-out one", async () => {
    const catalog = catalogWith({
      hosts: {
        copilot: hostWith(async () => ({ models })),
        "claude-code": hostWith(async () => ({ problem: "Sign in.", models })),
      },
    });
    const all = Object.fromEntries((await catalog.list()).map((p) => [p.id, p]));
    expect(all.copilot).toMatchObject({ usable: true, models });
    expect(all["claude-code"]).toMatchObject({ usable: false, problem: "Sign in.", models: [] });
  });

  it("asks a host once for both the list and the usability", async () => {
    const host = hostWith(async () => ({ models }));
    const catalog = catalogWith({ hosts: { "claude-code": host } });
    await catalog.list();
    await catalog.usability("claude-code");
    await catalog.usability("claude-code");
    expect(host.status).toHaveBeenCalledTimes(1);
  });

  it("caches for about 30 seconds, and `fresh` asks again", async () => {
    const host = hostWith(async () => ({ models }));
    const catalog = catalogWith({ hosts: { copilot: host } });
    await catalog.list();
    await catalog.list();
    expect(host.status).toHaveBeenCalledTimes(1);
    await catalog.list({ fresh: true });
    expect(host.status).toHaveBeenCalledTimes(2);
    await catalog.list();
    expect(host.status).toHaveBeenCalledTimes(2);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ["Date"] });
    try {
      await catalog.list();
    } finally {
      vi.useRealTimers();
    }
    expect(host.status).toHaveBeenCalledTimes(3);
  });
});

describe("costOf", () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 500_000, estimatedCostUsd: 0.5, credits: 7 };
  const catalog = catalogWith({ pricing: { priced: { inputPerMTok: 2, outputPerMTok: 4 } } });

  it("prices an API Provider's tokens in USD from the pricing, and an unlisted model costs nothing", () => {
    expect(catalog.costOf({ provider: "openai", model: "priced" }, usage)).toEqual({
      costUsd: 4,
      estimatedCostUsd: 0,
      credits: 0,
    });
    expect(catalog.costOf({ provider: "openai", model: "other" }, usage).costUsd).toBe(0);
  });

  it("counts Claude Code's estimate as an estimate, never as money", () => {
    expect(catalog.costOf({ provider: "claude-code", model: "priced" }, usage)).toEqual({
      costUsd: 0,
      estimatedCostUsd: 0.5,
      credits: 0,
    });
  });

  it("counts Copilot's spend in credits", () => {
    expect(catalog.costOf({ provider: "copilot", model: "priced" }, usage)).toEqual({
      costUsd: 0,
      estimatedCostUsd: 0,
      credits: 7,
    });
  });
});

describe("adapterFor", () => {
  it("returns the host of a Subscription Provider, and throws when there is none", () => {
    const host = new FakeHost([]);
    const catalog = catalogWith({ hosts: { copilot: host } });
    expect(catalog.adapterFor({ provider: "copilot", model: "m" })).toBe(host);
    expect(() => catalog.adapterFor({ provider: "claude-code", model: "m" })).toThrow(
      'Provider "claude-code" is not available',
    );
  });

  it("builds an API Provider's adapter from the chat model factory", () => {
    const seen: unknown[] = [];
    const catalog = createProviderCatalog({
      env: {},
      pricing: {},
      chatModelFactory: (spec) => {
        seen.push(spec);
        return { bindTools: () => ({}) } as never;
      },
    });
    expect(catalog.adapterFor({ provider: "openai", model: "m" }).startSession).toBeTypeOf("function");
    expect(seen).toEqual([{ provider: "openai", model: "m" }]);
  });
});
