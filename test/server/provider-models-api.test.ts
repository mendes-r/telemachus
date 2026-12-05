import { afterEach, expect, it } from "vitest";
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

async function apiWith(hosts: Record<string, HostAdapter>) {
  ws = createFixtureWorkspace({});
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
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

it("serves a signed-in Provider's model list", async () => {
  const { api } = await apiWith({ copilot: Object.assign(new FakeHost([]), { listModels: async () => models }) });
  expect(await api.providers.models("copilot")).toEqual({ models });
});

it("serves the sign-in problem and no models for a signed-out Provider", async () => {
  const host = Object.assign(new FakeHost([]), {
    signInProblem: async () => "Sign in first.",
    listModels: async (): Promise<never> => {
      throw new Error("signed out");
    },
  });
  const { api } = await apiWith({ copilot: host });
  expect(await api.providers.models("copilot")).toEqual({ problem: "Sign in first.", models: [] });
});

it("serves an empty list when the Provider can't list its models", async () => {
  const host = Object.assign(new FakeHost([]), {
    listModels: async (): Promise<never> => {
      throw new Error("boom");
    },
  });
  const { api } = await apiWith({ copilot: host });
  expect(await api.providers.models("copilot")).toEqual({ models: [] });
});

it("says a Provider without a host is not available", async () => {
  const { api } = await apiWith({});
  expect(await api.providers.models("claude-code")).toEqual({
    problem: 'Provider "claude-code" is not available yet',
    models: [],
  });
});

it("answers 404 for a Provider that has no model list", async () => {
  const { app } = await apiWith({});
  expect((await app.request("/api/providers/anthropic/models")).status).toBe(404);
});
