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

async function apiWith(hosts: Record<string, HostAdapter>, env: Record<string, string> = {}) {
  ws = createFixtureWorkspace({});
  engine = await openEngine({
    workspaceDir: ws.dir,
    env,
    hosts,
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
