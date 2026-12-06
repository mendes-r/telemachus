import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type HostAdapter } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createApi } from "../../src/ui/api.js";
import { FakeHost } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

// The Provider rules (usability, model lists, caching, timeouts) are tested in engine/provider-catalog.test.ts.
// These cases check only what the HTTP route and the browser client add.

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

it("serves usability and models, and the key never reaches the browser", async () => {
  const { api } = await apiWith(
    { copilot: Object.assign(new FakeHost([]), { status: async () => ({ models }) }) },
    { OPENAI_API_KEY: "sk-secret" },
  );
  const all = await byId(api);
  expect(all.openai).toMatchObject({ usable: true });
  expect(all.anthropic).toMatchObject({ usable: false });
  expect(all.anthropic.problem).toContain("ANTHROPIC_API_KEY");
  expect(all.copilot).toMatchObject({ usable: true, models });
  expect(JSON.stringify(all)).not.toContain("sk-secret");
});

it("serves a fresh answer when refresh is asked for, while plain requests keep the cached one", async () => {
  let calls = 0;
  const host = Object.assign(new FakeHost([]), {
    status: async () => {
      calls++;
      return { models };
    },
  });
  const { api } = await apiWith({ copilot: host });
  await api.providers.list();
  await api.providers.list();
  expect(calls).toBe(1);
  await api.providers.list({ fresh: true });
  expect(calls).toBe(2);
});

it("no longer serves a per-Provider model endpoint", async () => {
  const { app } = await apiWith({});
  expect((await app.request("/api/providers/copilot/models")).status).toBe(404);
});
