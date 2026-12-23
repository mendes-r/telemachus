import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCopilotHost, type CopilotHostOptions } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { fakeCopilot, reply, type Script } from "../support/fake-copilot.js";
import { spyOnToolCalls } from "../support/spy-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const model = "{ provider: copilot, name: gpt-5 }";
const step = (extra = "") => `
name: Hosted
steps:
  - id: a
    instruction: Do the work.
    model: ${model}
${extra}`;

interface Setup extends CopilotHostOptions {
  env?: Record<string, string>;
  hostEnv?: Record<string, string>;
  authenticated?: boolean;
  /** Reports what the adapter asked of the engine about tool calls, as `reports`. */
  spy?: boolean;
}

async function open(
  yaml: string,
  scripts: Script[],
  { env = {}, hostEnv, authenticated, spy, ...options }: Setup = {},
) {
  ws = createFixtureWorkspace({ "AGENTS.md": "Be kind.", ".telemachus/workflows/w.yaml": yaml });
  const copilot = fakeCopilot(scripts, { authenticated });
  const host = createCopilotHost({
    createClient: copilot.createClient,
    env: hostEnv,
    ghToken: async () => "gho_fromgh",
    baseDirectory: join(ws.dir, ".copilot-home"),
    ...options,
  });
  const spied = spy ? spyOnToolCalls(host) : { host, reports: [] };
  engine = await openEngine({
    workspaceDir: ws.dir,
    env,
    chatModelFactory: () => {
      throw new Error("no chat model for a subscription Provider");
    },
    hosts: { copilot: spied.host },
  });
  return { engine, host, copilot, reports: spied.reports };
}

async function run(yaml: string, scripts: Script[], setup: Setup = {}) {
  const opened = await open(yaml, scripts, setup);
  const record = await (await opened.engine.startRun("w", {})).done;
  return { ...opened, record };
}

describe("a Copilot session", () => {
  it("is locked down to the Step's own prompt and tools, in the Run's worktree, with auto-mode off", async () => {
    const { copilot, record } = await run(step("    files: { write: false }\n"), [reply("Done.")]);

    expect(record.error).toBeUndefined();
    expect(record.outputs.a).toBe("Done.");
    expect(copilot.options[0]).toMatchObject({ mode: "empty", baseDirectory: join(ws.dir, ".copilot-home") });
    const { config, updates, prompts, disconnected } = copilot.sessions[0];
    expect(config).toMatchObject({
      model: "gpt-5",
      availableTools: ["custom:*"],
      skipCustomInstructions: true,
      includedBuiltinSkills: [],
      includedBuiltinAgents: [],
      enableConfigDiscovery: false,
      enableSkills: false,
      streaming: true,
      workingDirectory: join(ws.dir, record.worktree!),
    });
    expect(config.systemMessage.mode).toBe("replace");
    expect(config.systemMessage.content).toContain("# Your instruction\nDo the work.");
    expect(config.systemMessage.content).toContain("Be kind.");
    expect(config).not.toHaveProperty("mcpServers");
    expect(config).not.toHaveProperty("skillDirectories");
    expect(config).not.toHaveProperty("onAutoModeSwitchRequest");
    expect(updates).toEqual([{ continueOnAutoMode: false }]);
    expect(config.tools.map((t: { name: string }) => t.name)).toEqual(["read_file", "search"]);
    for (const t of config.tools)
      expect(t).toMatchObject({ skipPermission: true, defer: "never", overridesBuiltInTool: true, isTerminal: false });
    expect(prompts).toEqual(["Begin."]);
    expect(disconnected).toBe(true);
    expect(copilot.deleted).toEqual(["s1"]);
  });

  it("refuses the model id auto, which would let Copilot choose the Step's model", async () => {
    const { copilot, record } = await run(step().replace("gpt-5", "auto"), []);
    expect(record.status).toBe("failed");
    expect(record.error).toContain('"auto"');
    expect(copilot.sessions).toEqual([]);
  });

  it("takes a JSON Output from extract, which ends the turn", async () => {
    const yaml = step("    output: { type: json, schema: { type: object, properties: { n: { type: number } } } }\n");
    const { copilot, record } = await run(yaml, [
      async ({ emit, call }) => {
        emit("assistant.turn_start", { turnId: "1" });
        await call("extract", { n: 1 });
        emit("session.idle");
      },
    ]);
    expect(record.error).toBeUndefined();
    expect(JSON.parse(record.outputs.a)).toEqual({ n: 1 });
    expect(copilot.sessions[0].config.tools).toMatchObject([{ name: "extract", isTerminal: true }]);
    expect(copilot.sessions[0].results[0]).toEqual({ textResultForLlm: "Output received.", resultType: "success" });
  });
});

/** A model as Copilot lists it, with whether it says it can be told how to reason. */
const listed = (id: string, reasoningEffort: boolean) => ({
  id,
  name: id,
  capabilities: { supports: { reasoningEffort } },
});
const summaryRefused: Script = ({ emit }) => {
  emit("assistant.turn_start", { turnId: "1" });
  emit("session.error", {
    errorType: "query",
    message: "Unsupported value: 'concise' is not supported with the 'gpt-5' model.",
    providerErrorParam: "reasoning.summary",
    statusCode: 400,
  });
  emit("session.idle");
};

describe("reasoning summaries on Copilot", () => {
  it("are asked for, concise, of a model that can be told how to reason, and its effort is not set", async () => {
    const { engine, copilot } = await open(step(), [reply("Done.")]);
    copilot.models = [listed("gpt-5", true)];
    await (
      await engine.startRun("w", {})
    ).done;
    expect(copilot.sessions[0].config.reasoningSummary).toBe("concise");
    expect(copilot.sessions[0].config).not.toHaveProperty("reasoningEffort");
  });

  it.each([
    ["a model that can't be", [listed("gpt-5", false)], false],
    ["any model when the list can't be had", [], true],
  ])("are not asked of %s, which runs as before", async (_, models, modelsFail) => {
    const { engine, copilot } = await open(step(), [reply("Done.")]);
    Object.assign(copilot, { models, modelsFail });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.outputs.a).toBe("Done.");
    expect(copilot.sessions[0].config).not.toHaveProperty("reasoningSummary");
  });

  it("are done without when the model refuses them: the same Turn runs again, and later Steps don't ask", async () => {
    const yaml = `${step("    maxTurns: 1\n")}  - id: b
    instruction: Go on.
    model: ${model}
transitions:
  - { from: a, to: b }
`;
    const { engine, copilot } = await open(yaml, [summaryRefused, reply("Done."), reply("Also done.")]);
    copilot.models = [listed("gpt-5", true)];
    const record = await (await engine.startRun("w", {})).done;
    expect(record.error).toBeUndefined();
    expect(record.outputs).toMatchObject({ a: "Done.", b: "Also done." });
    expect(copilot.sessions.map((s) => s.config.reasoningSummary)).toEqual(["concise", undefined, undefined]);
    expect(copilot.sessions[1].prompts).toEqual(copilot.sessions[0].prompts);
    expect(copilot.sessions[0].disconnected).toBe(true);
    expect(copilot.deleted).toEqual(["s1", "s2", "s3"]);
  });
});

const toolRequests = (...names: string[]) => ({
  content: "",
  messageId: "m",
  toolRequests: names.map((name, i) => ({ toolCallId: `c${i}`, name, arguments: { name: "secret" } })),
});

describe("tools on Copilot", () => {
  it("announces a reply's tool calls under the reply's id, and forwards a call under it", async () => {
    const { reports } = await run(
      step("    files: { write: true }\n"),
      [
        async ({ emit, call }) => {
          emit("assistant.turn_start", { turnId: "1" });
          emit("assistant.message", toolRequests("write_file", "bash"));
          await call("write_file", { path: "f", content: "x" });
          emit("session.idle");
        },
      ],
      { spy: true },
    );
    expect(reports).toEqual([
      {
        type: "replyCalls",
        replyId: "m",
        calls: [
          { name: "write_file", callId: "c0" },
          { name: "bash", callId: "c1" },
        ],
      },
      { type: "callTool", name: "write_file", callId: "c0", replyId: "m" },
    ]);
  });
});

/** A model that keeps writing files until the session is aborted. */
const looping: Script = async ({ emit, call, aborted }) => {
  for (let n = 0; n < 20 && !aborted(); n++) {
    emit("assistant.turn_start", { turnId: String(n) });
    if (aborted()) return;
    await call("write_file", { path: `f${n}.txt`, content: "x" });
  }
};

const failing =
  (errorType: string): Script =>
  ({ emit }) => {
    emit("assistant.turn_start", { turnId: "1" });
    emit("session.error", { errorType, message: `${errorType} hit` });
  };

describe("Turns, usage and limits on Copilot", () => {
  it("counts turn starts, and aborts the session at the Step's Turn limit", async () => {
    const { copilot, record } = await run(step("    files: { write: true }\nmaxTurns: 3\n"), [looping]);
    expect(record.error).toBe('Step "a" used all 3 Turns without producing its Output');
    expect(copilot.sessions[0].aborts).toBeGreaterThan(0);
    expect(copilot.sessions[0].results).toHaveLength(3);
    expect(record.events.filter((e) => e.type === "turn")).toHaveLength(3);
  });

  it("ignores a sub-agent's turns and replies", async () => {
    const { record } = await run(step("maxTurns: 1\n"), [
      ({ emit }) => {
        emit("assistant.turn_start", { turnId: "1" });
        emit("assistant.turn_start", { turnId: "2" }, { agentId: "sub" });
        emit("assistant.message", { content: "mine", messageId: "m" });
        emit("assistant.message", { content: "theirs", messageId: "n" }, { agentId: "sub" });
        emit("session.idle");
      },
    ]);
    expect(record.outputs.a).toBe("mine");
    expect(record.measurements.steps.a.turns).toBe(1);
  });

  it("measures tokens and AI credits, and no money", async () => {
    const usage = { inputTokens: 100, outputTokens: 7, copilotUsage: { totalNanoAiu: 1_500_000_000 } };
    const { record } = await run(step(), [reply("ok", usage)]);
    expect(record.measurements.steps.a).toMatchObject({ inputTokens: 100, outputTokens: 7, credits: 1.5, costUsd: 0 });
    expect(record.measurements.total.credits).toBe(1.5);
  });

  for (const errorType of ["rate_limit", "quota"])
    it(`pauses the Run on a ${errorType} error`, async () => {
      const { record } = await run(step(), [failing(errorType)]);
      expect(record.status).toBe("paused");
      expect(record.events.at(-1)).toMatchObject({ type: "run-paused", reason: `${errorType} hit` });
    });

  it("fails the Step on any other error", async () => {
    const { record } = await run(step(), [failing("authentication")]);
    expect(record.status).toBe("failed");
    expect(record.error).toBe("authentication hit");
  });

  it("aborts the session when the Run is cancelled, and stops the client when the engine closes", async () => {
    const { copilot, engine } = await open(step(), [({ emit }) => emit("assistant.turn_start", { turnId: "1" })]);
    const handle = await engine.startRun("w", {});
    await expect.poll(() => copilot.sessions[0]?.prompts.length, { timeout: 5000 }).toBe(1);
    await engine.cancelRun(handle.id);
    expect((await handle.done).status).toBe("cancelled");
    await expect.poll(() => copilot.sessions[0].disconnected).toBe(true);
    expect(copilot.sessions[0].aborts).toBe(1);
    await engine.close();
    expect(copilot.stopped).toBe(1);
  });
});

describe("signing in to Copilot", () => {
  it("uses the gh token, and keeps keys that would override the login away from the runtime", async () => {
    const hostEnv = {
      PATH: "/bin",
      GH_TOKEN: "a",
      GITHUB_TOKEN: "b",
      COPILOT_PROVIDER_BASE_URL: "c",
      COPILOT_MODEL: "d",
      COPILOT_HOME: "e",
      COPILOT_API_URL: "f",
      COPILOT_API_TOKEN: "g",
      COPILOT_PROVIDERS_CONFIG: "h",
      GITHUB_COPILOT_API_TOKEN: "i",
    };
    const seen: unknown[] = [];
    const { copilot } = await run(step(), [reply("ok")], {
      hostEnv,
      ghToken: async (e) => (seen.push(e), "gho_fromgh"),
    });
    expect(copilot.options[0].gitHubToken).toBe("gho_fromgh");
    expect(copilot.options[0].env).toEqual({ PATH: "/bin" });
    expect(seen).toEqual([{ PATH: "/bin" }]);
  });

  it("prefers COPILOT_GITHUB_TOKEN", async () => {
    const { copilot } = await run(step(), [reply("ok")], { hostEnv: { COPILOT_GITHUB_TOKEN: "github_pat_x" } });
    expect(copilot.options[0].gitHubToken).toBe("github_pat_x");
  });

  it("leaves a classic token unused and relies on the Copilot login", async () => {
    const { copilot } = await run(step(), [reply("ok")], { ghToken: async () => "ghp_classic" });
    expect(copilot.options[0]).not.toHaveProperty("gitHubToken");
    expect(copilot.options[0].useLoggedInUser).toBe(true);
  });

  it("is a problem on the Workflow when signed out; it can be saved but not run", async () => {
    const { engine, copilot } = await open(step(), [], { authenticated: false, ghToken: async () => undefined });
    const [entry] = await engine.workflows();
    expect(entry.valid).toBe(false);
    expect(entry.issues).toMatchObject([
      {
        rule: "unusable-model-profile",
        step: "a",
        reason: "Copilot is not signed in. Run `gh auth login`, or sign in to Copilot with `copilot login`.",
      },
    ]);
    await expect(engine.startRun("w", {})).rejects.toMatchObject({ code: "model-profile-unusable" });
    expect((await engine.saveWorkflow("w", entry.workflow)).workflow?.steps[0].model).toMatch(/^Copilot · /);
    // The check is cached, not repeated for every list, save and start.
    expect(copilot.authChecks).toBe(1);
  });

  it("gives up on a check that never answers, and checks afresh next time", async () => {
    let hang = true;
    const copilot = fakeCopilot();
    const host = createCopilotHost({
      createClient: (options) => {
        const client = copilot.createClient(options);
        return hang ? { ...client, getAuthStatus: () => new Promise<never>(() => {}) } : client;
      },
      ghToken: async () => undefined,
      signInTimeoutMs: 20,
    });
    const failed = await host.status!();
    expect(failed.problem).toContain("Checking failed");
    expect(failed.detail).toBe("timed out");
    await expect.poll(() => copilot.stopped).toBe(1);
    hang = false;
    expect((await host.status!()).problem).toBeUndefined();
  });

  it("lists Copilot's own model ids, leaving out disabled ones and auto", async () => {
    const { host, copilot } = await open(step(), []);
    copilot.models = [
      { id: "auto", name: "Auto" },
      { id: "gpt-5", name: "GPT-5", policy: { state: "enabled" } },
      { id: "off", name: "Off", policy: { state: "disabled" } },
    ];
    expect((await host.status!()).models).toEqual([{ id: "gpt-5", name: "GPT-5" }]);
  });
});
