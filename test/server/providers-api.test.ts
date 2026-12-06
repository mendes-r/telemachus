import { afterEach, expect, it, vi } from "vitest";
import { openEngine, type Engine, type HostAdapter } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createApi } from "../../src/ui/api.js";
import { FakeHost } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

async function apiWith(
  hosts: Record<string, HostAdapter>,
  env: Record<string, string> = {},
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>,
  modelListTimeoutMs?: number,
) {
  ws = createFixtureWorkspace({});
  engine = await openEngine({
    workspaceDir: ws.dir,
    env,
    hosts,
    ...(fetchFn ? { fetch: fetchFn as typeof fetch } : {}),
    ...(modelListTimeoutMs ? { modelListTimeoutMs } : {}),
    chatModelFactory: () => {
      throw new Error("no model is called");
    },
  });
  const app = createApp(engine);
  const api = createApi({ fetch: async (url, init) => app.request(url, init), EventSource: undefined as never });
  return { app, api };
}

const models = [{ id: "m-1", name: "Model One" }];
const byId = async (api: Awaited<ReturnType<typeof apiWith>>["api"]) =>
  Object.fromEntries((await api.providers.list()).map((p) => [p.id, p]));

it("lists every supported Provider with a label from the server and its kind", async () => {
  const { api } = await apiWith({});
  const list = await api.providers.list();
  expect(list.map((p) => p.id)).toEqual(["anthropic", "openai", "azure-openai", "ollama", "claude-code", "copilot"]);
  const all = Object.fromEntries(list.map((p) => [p.id, p]));
  expect(all.openai).toMatchObject({ label: "openai · API", kind: "api" });
  expect(all["claude-code"]).toMatchObject({ label: "claude-code · subscription (SDK)", kind: "subscription" });
});

it("marks an API Provider usable when its key is in the Workspace, and says which key is missing when not", async () => {
  const { api } = await apiWith({}, { OPENAI_API_KEY: "sk-secret" });
  const all = await byId(api);
  expect(all.openai).toMatchObject({ usable: true, models: [] });
  expect(all.anthropic).toMatchObject({ usable: false });
  expect(all.anthropic.problem).toContain("ANTHROPIC_API_KEY");
  expect(all.ollama.usable).toBe(true);
  expect(JSON.stringify(all)).not.toContain("sk-secret");
});

it("serves a signed-in subscription Provider's model list", async () => {
  const { api } = await apiWith({ copilot: Object.assign(new FakeHost([]), { listModels: async () => models }) });
  expect((await byId(api)).copilot).toMatchObject({ usable: true, models });
});

it("serves the sign-in problem and no models for a signed-out Provider", async () => {
  const host = Object.assign(new FakeHost([]), {
    signInProblem: async () => "Sign in first.",
    listModels: async (): Promise<never> => {
      throw new Error("signed out");
    },
  });
  const { api } = await apiWith({ copilot: host });
  expect((await byId(api)).copilot).toMatchObject({ usable: false, problem: "Sign in first.", models: [] });
});

it("serves an empty list when the Provider can't list its models", async () => {
  const host = Object.assign(new FakeHost([]), {
    listModels: async (): Promise<never> => {
      throw new Error("boom");
    },
  });
  const { api } = await apiWith({ copilot: host });
  expect((await byId(api)).copilot).toMatchObject({ usable: true, models: [] });
});

it("keeps a subscription Provider usable and shows a status line when its model list failed", async () => {
  const host = Object.assign(new FakeHost([]), {
    listModels: async (): Promise<never> => {
      throw new Error("boom with /secret/path");
    },
  });
  const { api } = await apiWith({ copilot: host });
  const copilot = (await byId(api)).copilot;
  expect(copilot).toMatchObject({ usable: true, models: [], modelsProblem: expect.stringContaining("copilot") });
  expect(JSON.stringify(copilot)).not.toContain("/secret/path");
});

it("does not forward the host's raw error text when its sign-in could not be checked", async () => {
  const host = Object.assign(new FakeHost([]), {
    signInProblem: async (): Promise<never> => {
      throw new Error("token sk-leak at /home/me");
    },
  });
  const { api } = await apiWith({ copilot: host });
  const copilot = (await byId(api)).copilot;
  expect(copilot.usable).toBe(false);
  expect(JSON.stringify(copilot)).not.toMatch(/sk-leak|\/home\/me/);
});

it("says a subscription Provider without a host is not available", async () => {
  const { api } = await apiWith({});
  expect((await byId(api))["claude-code"]).toMatchObject({
    usable: false,
    problem: 'Provider "claude-code" is not available yet',
    models: [],
  });
});

it("caches an answer for about 30 seconds, so several panels don't repeat the checks", async () => {
  let calls = 0;
  const host = Object.assign(new FakeHost([]), {
    listModels: async () => {
      calls++;
      return models;
    },
  });
  const { api } = await apiWith({ copilot: host });
  await api.providers.list();
  await api.providers.list();
  expect(calls).toBe(1);
  vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ["Date"] });
  try {
    await api.providers.list();
  } finally {
    vi.useRealTimers();
  }
  expect(calls).toBe(2);
});

it("no longer serves a per-Provider model endpoint", async () => {
  const { app } = await apiWith({});
  expect((await app.request("/api/providers/copilot/models")).status).toBe(404);
});

/** A fake of the three API model lists, recording each call and the key it carried. */
function fakeLists(overrides: { fail?: string[]; hang?: string[] } = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
    const host = new URL(url).host;
    if (overrides.hang?.includes(host))
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    if (overrides.fail?.includes(host)) return new Response("nope", { status: 500 });
    if (host === "api.anthropic.com")
      return Response.json({ data: [{ id: "claude-x", display_name: "Claude X" }, { id: "claude-y" }] });
    if (host === "api.openai.com") return Response.json({ data: [{ id: "gpt-b" }, { id: "gpt-a" }] });
    if (host === "ollama.test:11434") return Response.json({ models: [{ name: "llama3:8b" }] });
    return new Response("?", { status: 404 });
  };
  return { calls, fetchFn };
}

it("lists the models of Anthropic, OpenAI and Ollama with the key from the Workspace, and the key never reaches the browser", async () => {
  const { calls, fetchFn } = fakeLists();
  const { api } = await apiWith(
    {},
    {
      ANTHROPIC_API_KEY: "sk-ant-secret",
      OPENAI_API_KEY: "sk-oai-secret",
      OLLAMA_BASE_URL: "http://ollama.test:11434",
    },
    fetchFn,
  );
  const all = await byId(api);
  expect(all.anthropic.models).toEqual([
    { id: "claude-x", name: "Claude X" },
    { id: "claude-y", name: "claude-y" },
  ]);
  expect(all.openai.models).toEqual([
    { id: "gpt-a", name: "gpt-a" },
    { id: "gpt-b", name: "gpt-b" },
  ]);
  expect(all.ollama.models).toEqual([{ id: "llama3:8b", name: "llama3:8b" }]);
  expect(calls.find((c) => c.url.includes("anthropic"))?.headers["x-api-key"]).toBe("sk-ant-secret");
  expect(calls.find((c) => c.url.includes("openai"))?.headers.Authorization).toBe("Bearer sk-oai-secret");
  expect(JSON.stringify(all)).not.toMatch(/secret/);
});

it("lists no models for Azure, and calls nothing for an API Provider whose key is missing", async () => {
  const { calls, fetchFn } = fakeLists();
  const { api } = await apiWith({}, { AZURE_OPENAI_API_KEY: "k" }, fetchFn);
  const all = await byId(api);
  expect(all["azure-openai"]).toMatchObject({ usable: true, models: [] });
  expect(all.anthropic.models).toEqual([]);
  expect(calls.map((c) => new URL(c.url).host)).toEqual(["localhost:11434"]);
});

it("falls back to no models and a short status line when a list call fails or runs out of time", async () => {
  const { fetchFn } = fakeLists({ fail: ["api.anthropic.com"], hang: ["api.openai.com"] });
  const { api } = await apiWith({}, { ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }, fetchFn, 50);
  const all = await byId(api);
  expect(all.anthropic).toMatchObject({ usable: true, models: [] });
  expect(all.anthropic.modelsProblem).toMatch(/anthropic/);
  expect(all.openai).toMatchObject({ usable: true, models: [] });
  expect(all.openai.modelsProblem).toMatch(/openai.*too long/i);
  expect(JSON.stringify(all)).not.toMatch(/"o"|"a"/);
});

it("serves a fresh answer when refresh is asked for, while plain requests keep the cached one", async () => {
  let calls = 0;
  const host = Object.assign(new FakeHost([]), {
    listModels: async () => {
      calls++;
      return models;
    },
  });
  const { api } = await apiWith({ copilot: host });
  await api.providers.list();
  await api.providers.list();
  expect(calls).toBe(1);
  await api.providers.list({ fresh: true });
  expect(calls).toBe(2);
  await api.providers.list();
  expect(calls).toBe(2);
});
