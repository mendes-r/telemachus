import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEnvironment } from "../../src/engine/index.js";
import { fakeClaudeQuery } from "../support/fake-claude-query.js";
import { fakeCopilot } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let home: string;
afterEach(() => {
  ws?.cleanup();
  if (home) rmSync(home, { recursive: true, force: true });
});

/** A Workspace with this `.env`, and a machine with these Connections, in a home folder of the test's own. */
function machine({ shell = {}, connections, dotenv = "" }: Machine = {}) {
  ws = createFixtureWorkspace({ ".env": dotenv });
  home = mkdtempSync(join(tmpdir(), "telemachus-home-"));
  const settingsFile = join(home, "settings.json");
  if (connections) writeFileSync(settingsFile, JSON.stringify({ connections }));
  return { settingsFile, environment: openEnvironment({ workspaceDir: ws.dir, settingsFile, shell }) };
}
interface Machine {
  shell?: Record<string, string>;
  connections?: Record<string, Record<string, string>>;
  dotenv?: string;
}

/** What the Copilot host hands its runtime and its `gh auth token` call, after a sign-in check. */
async function signIn(env: Record<string, string | undefined>) {
  const copilot = fakeCopilot();
  const gh: Record<string, string | undefined>[] = [];
  const host = createCopilotHost({
    createClient: copilot.createClient,
    env,
    ghToken: async (e) => (gh.push(e), "gho_fromgh"),
    baseDirectory: join(home, "copilot"),
  });
  await host.status!();
  await host.close!();
  return { runtime: copilot.options[0]!.env, gh: gh[0]! };
}

describe("GH_HOST", () => {
  it("reaches the Copilot host and its gh auth token call when set only in this machine's Connections", async () => {
    const { environment } = machine({ shell: { PATH: "/bin" }, connections: { copilot: { GH_HOST: "ghe.corp" } } });
    const { runtime, gh } = await signIn(environment.values);
    expect(runtime).toEqual({ PATH: "/bin", GH_HOST: "ghe.corp" });
    expect(gh).toEqual({ PATH: "/bin", GH_HOST: "ghe.corp" });
  });

  it("reaches them when set only in the Workspace .env", async () => {
    const { environment } = machine({ shell: { PATH: "/bin" }, dotenv: "GH_HOST=ghe.workspace\n" });
    const { runtime, gh } = await signIn(environment.values);
    expect(runtime).toEqual({ PATH: "/bin", GH_HOST: "ghe.workspace" });
    expect(gh).toEqual({ PATH: "/bin", GH_HOST: "ghe.workspace" });
  });
});

describe("the merged environment", () => {
  it("takes each value from the shell, then Connections, then the Workspace .env", () => {
    const { environment } = machine({
      shell: { GH_HOST: "from-shell" },
      connections: { copilot: { GH_HOST: "from-machine" }, ollama: { OLLAMA_BASE_URL: "http://machine:1" } },
      dotenv: "GH_HOST=from-env\nOLLAMA_BASE_URL=http://env:1\nAZURE_OPENAI_API_VERSION=v-env\n",
    });
    expect(environment.values).toMatchObject({
      GH_HOST: "from-shell",
      OLLAMA_BASE_URL: "http://machine:1",
      AZURE_OPENAI_API_VERSION: "v-env",
    });
    expect(["GH_HOST", "OLLAMA_BASE_URL", "AZURE_OPENAI_API_VERSION", "NOPE"].map(environment.sourceOf)).toEqual([
      "shell",
      "machine",
      "workspace",
      undefined,
    ]);
  });

  it("lets a lower source give a value that a higher one leaves empty", () => {
    const { environment } = machine({ shell: { GH_HOST: "" }, dotenv: "GH_HOST=from-env\n" });
    expect(environment.values.GH_HOST).toBe("from-env");
    expect(environment.sourceOf("GH_HOST")).toBe("workspace");
  });
});

describe("a Subscription Provider's host", () => {
  const redirects = [
    "ANTHROPIC_API_KEY=k",
    "ANTHROPIC_BASE_URL=u",
    "ANTHROPIC_MODEL=m",
    "COPILOT_MODEL=m",
    "COPILOT_API_URL=u",
    "GH_TOKEN=t",
    "GITHUB_TOKEN=t",
  ];
  const workspaceAndMachine: Machine = {
    shell: { PATH: "/bin" },
    connections: { copilot: { GH_HOST: "ghe.corp" } },
    dotenv: ["HTTPS_PROXY=http://proxy.corp", ...redirects].join("\n"),
  };

  it("claude-code gets the merged environment, without what would redirect or rebill it", async () => {
    const { environment } = machine(workspaceAndMachine);
    const claude = fakeClaudeQuery([]);
    await claudeCodeHost({ query: claude.query, env: environment.values }).status!();
    const { env } = claude.probes[0]!.options;
    expect(env).toMatchObject({ PATH: "/bin", GH_HOST: "ghe.corp", HTTPS_PROXY: "http://proxy.corp" });
    expect(Object.keys(env).filter((name) => name.startsWith("ANTHROPIC_"))).toEqual([]);
  });

  it("copilot gets it too, without what would redirect it or sign in as someone else", async () => {
    const { environment } = machine(workspaceAndMachine);
    const { runtime } = await signIn(environment.values);
    expect(runtime).toMatchObject({ PATH: "/bin", GH_HOST: "ghe.corp", HTTPS_PROXY: "http://proxy.corp" });
    for (const name of ["COPILOT_MODEL", "COPILOT_API_URL", "GH_TOKEN", "GITHUB_TOKEN"])
      expect(runtime).not.toHaveProperty(name);
  });
});
