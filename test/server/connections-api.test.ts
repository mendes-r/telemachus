import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, openEnvironment, type Engine, type HostAdapter } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createApi } from "../../src/ui/api.js";
import { fakeCopilot } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
let home: string;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
  if (home) rmSync(home, { recursive: true, force: true });
});

interface Setup {
  shell?: Record<string, string>;
  dotenv?: string;
  /** What is already in this machine's settings file. */
  settings?: string;
  hosts?: (env: Record<string, string | undefined>) => Record<string, HostAdapter>;
}

/** The server over a Workspace, with a settings file in a home folder of the test's own. */
async function serve({ shell = {}, dotenv = "", settings, hosts }: Setup = {}) {
  ws = createFixtureWorkspace({ ".env": dotenv });
  home = mkdtempSync(join(tmpdir(), "telemachus-home-"));
  const settingsFile = join(home, ".telemachus", "settings.json");
  if (settings !== undefined) {
    mkdirSync(join(home, ".telemachus"));
    writeFileSync(settingsFile, settings);
  }
  const environment = openEnvironment({ workspaceDir: ws.dir, settingsFile, shell });
  engine = await openEngine({
    workspaceDir: ws.dir,
    environment,
    hosts: hosts?.(environment.values),
    // No API Provider answers: only what is configured is of interest here.
    fetch: async () => new Response("{}", { status: 503 }),
    chatModelFactory: () => {
      throw new Error("no model is called");
    },
  });
  const app = createApp(engine);
  const api = createApi({ fetch: async (url, init) => app.request(url, init), EventSource: undefined as never });
  const put = (provider: string, body: unknown) =>
    app.request(`/api/connections/${provider}`, { method: "PUT", body: JSON.stringify(body) });
  const saved = () => JSON.parse(readFileSync(settingsFile, "utf8"));
  return { app, api, put, saved, settingsFile, environment };
}

const valuesOf = async (api: Awaited<ReturnType<typeof serve>>["api"]) =>
  Object.fromEntries((await api.providers.list()).map((p) => [p.id, p.values]));

describe("GET /api/providers", () => {
  it("says for each value a Provider needs where it was found, and never the value", async () => {
    const { api } = await serve({
      shell: { OPENAI_API_KEY: "sk-from-shell" },
      dotenv: "AZURE_OPENAI_API_KEY=azure-from-env\nAZURE_OPENAI_API_VERSION=v-from-env\n",
      settings: JSON.stringify({ connections: { copilot: { GH_HOST: "ghe.corp" } } }),
    });
    expect(await valuesOf(api)).toEqual({
      anthropic: [{ name: "ANTHROPIC_API_KEY", secret: true }],
      openai: [{ name: "OPENAI_API_KEY", secret: true, source: "shell" }],
      "azure-openai": [
        { name: "AZURE_OPENAI_API_KEY", secret: true, source: "workspace" },
        { name: "AZURE_OPENAI_API_INSTANCE_NAME", secret: false },
        { name: "AZURE_OPENAI_API_VERSION", secret: false, source: "workspace" },
      ],
      ollama: [{ name: "OLLAMA_BASE_URL", secret: false }],
      "claude-code": [{ name: "CLAUDE_CODE_OAUTH_TOKEN", secret: true }],
      copilot: [
        { name: "COPILOT_GITHUB_TOKEN", secret: true },
        { name: "GH_HOST", secret: false, source: "machine" },
      ],
    });
    const text = JSON.stringify(await api.providers.list());
    expect(text).not.toContain("sk-from-shell");
    expect(text).not.toContain("azure-from-env");
  });
});

describe("Connections over HTTP", () => {
  const none = {
    "azure-openai": { AZURE_OPENAI_API_INSTANCE_NAME: "", AZURE_OPENAI_API_VERSION: "" },
    ollama: { OLLAMA_BASE_URL: "" },
    copilot: { GH_HOST: "" },
  };

  it("lists every value a Connection may hold, empty when this machine has no settings file", async () => {
    const { api, settingsFile } = await serve();
    expect(await api.connections.get()).toEqual(none);
    expect(existsSync(settingsFile)).toBe(false);
  });

  it("saves a Provider's values to this machine's settings file, and they apply at once", async () => {
    const { api, saved, environment } = await serve({ dotenv: "OLLAMA_BASE_URL=http://env:1\n" });
    expect((await valuesOf(api)).ollama).toEqual([{ name: "OLLAMA_BASE_URL", secret: false, source: "workspace" }]);

    const after = await api.connections.save("ollama", { OLLAMA_BASE_URL: " http://machine:2 " });

    expect(after).toEqual({ ...none, ollama: { OLLAMA_BASE_URL: "http://machine:2" } });
    expect(await api.connections.get()).toEqual(after);
    expect(saved()).toEqual({ connections: { ollama: { OLLAMA_BASE_URL: "http://machine:2" } } });
    expect(environment.values.OLLAMA_BASE_URL).toBe("http://machine:2");
    // Not the cached list from before the save.
    expect((await valuesOf(api)).ollama).toEqual([{ name: "OLLAMA_BASE_URL", secret: false, source: "machine" }]);
  });

  it("removes a value saved as empty, so the next source shows through, and keeps what it wasn't given", async () => {
    const { api, saved, environment } = await serve({
      dotenv: "AZURE_OPENAI_API_VERSION=v-env\n",
      settings: JSON.stringify({
        theme: "dark",
        connections: {
          "azure-openai": { AZURE_OPENAI_API_VERSION: "v-machine", AZURE_OPENAI_API_INSTANCE_NAME: "i" },
          copilot: { GH_HOST: "ghe.corp" },
        },
      }),
    });
    await api.connections.save("azure-openai", { AZURE_OPENAI_API_VERSION: "" });
    expect(saved()).toEqual({
      theme: "dark",
      connections: { "azure-openai": { AZURE_OPENAI_API_INSTANCE_NAME: "i" }, copilot: { GH_HOST: "ghe.corp" } },
    });
    expect(environment.values.AZURE_OPENAI_API_VERSION).toBe("v-env");
    await api.connections.save("copilot", { GH_HOST: "" });
    expect(environment.values).not.toHaveProperty("GH_HOST");
  });

  it.each([
    ["an API key", "openai", { OPENAI_API_KEY: "sk-abc" }],
    ["a token", "copilot", { COPILOT_GITHUB_TOKEN: "github_pat_abc" }],
    ["a key beside an allowed value", "azure-openai", { AZURE_OPENAI_API_VERSION: "v", AZURE_OPENAI_API_KEY: "k" }],
    ["a token typed as a host", "copilot", { GH_HOST: "gho_abcdef123456" }],
    ["a password inside an address", "ollama", { OLLAMA_BASE_URL: "https://me:hunter2@ollama.corp" }],
    ["a value that isn't text", "copilot", { GH_HOST: 3 }],
    ["a Provider with no Connection", "anthropic", { GH_HOST: "x" }],
  ])("refuses %s and stores nothing", async (_, provider, body) => {
    const { put, settingsFile } = await serve();
    const res = await put(provider, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid-connection" });
    expect(existsSync(settingsFile)).toBe(false);
  });

  it("never hands out or applies a key written into the settings file by hand", async () => {
    const { api, environment } = await serve({
      settings: JSON.stringify({ connections: { openai: { OPENAI_API_KEY: "sk-hand" }, copilot: { GH_TOKEN: "t" } } }),
    });
    expect(await api.connections.get()).toEqual(none);
    expect(environment.values).toEqual({});
  });

  it("starts without Connections when the settings file can't be read, and won't write over it", async () => {
    const { api, put, settingsFile } = await serve({ settings: "{ not json" });
    expect(await api.connections.get()).toEqual(none);
    const res = await put("copilot", { GH_HOST: "ghe.corp" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("settings.json");
    expect(readFileSync(settingsFile, "utf8")).toBe("{ not json");
  });

  it("restarts the Copilot runtime when the host it signs in to changes", async () => {
    const copilot = fakeCopilot();
    const { api } = await serve({
      hosts: (env) => ({
        copilot: createCopilotHost({
          env,
          createClient: copilot.createClient,
          ghToken: async () => undefined,
          baseDirectory: join(home, "copilot"),
        }),
      }),
    });
    await api.providers.list();
    await api.connections.save("copilot", { GH_HOST: "ghe.corp" });
    await api.providers.list();
    expect(copilot.options.map((o) => o.env.GH_HOST)).toEqual([undefined, "ghe.corp"]);
    expect(copilot.stopped).toBe(1);
  });
});
