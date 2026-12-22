import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it, vi } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => {
  ws?.cleanup();
  rmSync(logPath(), { force: true });
});

const json = (v: unknown) => JSON.stringify(v);
const logDir = mkdtempSync(join(tmpdir(), "telemachus-log-"));
const logPath = () => join(logDir, "start.log");

/** A fixture server that records its start in the start log under `label`. */
const logged = (label: string, tools: string[], env: Record<string, string> = {}) => ({
  ...fixtureServer(...tools),
  env: { FIXTURE_LOG: logPath(), FIXTURE_LABEL: label, ...env },
});
const started = () =>
  existsSync(logPath())
    ? readFileSync(logPath(), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(" ") as [string, string])
    : [];

const workflow = (steps: string) => `name: Tools\nsteps:\n${steps}`;
const step = (id: string, tools: [string, string][]) =>
  `  - id: ${id}\n    instruction: Do ${id}.\n    model: { name: m }\n    mcpTools:\n${tools
    .map(([server, tool]) => `      - { server: ${server}, tool: ${tool} }`)
    .join("\n")}\n`;

async function setup(opts: {
  mcp: Record<string, unknown>;
  steps: string;
  models: ScriptedChatModel[];
  env?: Record<string, string>;
  files?: Record<string, string>;
}) {
  ws = createFixtureWorkspace({
    ".mcp.json": json({ mcpServers: opts.mcp }),
    ".telemachus/workflows/w.yaml": workflow(opts.steps),
    ...opts.files,
  });
  let n = 0;
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k", ...opts.env },
    chatModelFactory: () => opts.models[n++]!,
  });
}

it("starts only the MCP servers the Run's Steps reference", async () => {
  const engine = await setup({
    mcp: { used: logged("used", ["read"]), unused: logged("unused", ["other"]) },
    steps: step("a", [["used", "read"]]),
    models: [new ScriptedChatModel([new AIMessage("done")])],
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.status).toBe("succeeded");
  expect(started().map(([label]) => label)).toEqual(["used"]);
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const call = (name: string, args: Record<string, unknown>, id = "c1") =>
  new AIMessage({ content: "", tool_calls: [{ name, args, id }] });

it("a missing secret is reported before the Run starts, and no server is started", async () => {
  const engine = await setup({
    mcp: { used: logged("used", ["read"], { TOKEN: "${GITHUB_TOKEN}" }) },
    steps: step("a", [["used", "read"]]),
    models: [new ScriptedChatModel([])],
  });
  await expect(engine.startRun("w", {})).rejects.toMatchObject({ code: "invalid-workflow" });
  await expect(engine.startRun("w", {})).rejects.toMatchObject({ problems: [expect.stringContaining("GITHUB_TOKEN")] });
  expect(started()).toEqual([]);
  expect(await engine.listRuns()).toEqual([]);
});

it("resolves secrets from the environment", async () => {
  const engine = await setup({
    mcp: { used: logged("used", ["read"], { A: "${env:FROM_ENV}", B: "${FROM_OTHER}" }) },
    steps: step("a", [["used", "read"]]),
    models: [new ScriptedChatModel([new AIMessage("ok")])],
    env: { FROM_ENV: "1", FROM_OTHER: "2" },
  });
  expect((await (await engine.startRun("w", {})).done).status).toBe("succeeded");
});

it("offers the Step exactly its declared tools", async () => {
  const model = new ScriptedChatModel([new AIMessage("one")]);
  const engine = await setup({
    mcp: { files: logged("files", ["read", "write"]), web: logged("web", ["fetch"]) },
    steps: step("a", [["files", "read"]]),
    models: [model],
  });
  await (
    await engine.startRun("w", {})
  ).done;
  expect(model.calls[0]!.tools).toEqual(["files__read"]);
});

it("offers each Step of a sequence its own tools, and starts the servers of all of them", async () => {
  const m1 = new ScriptedChatModel([new AIMessage("one")]);
  const m2 = new ScriptedChatModel([new AIMessage("two")]);
  const engine = await setup({
    mcp: { files: logged("files", ["read", "write"]), web: logged("web", ["fetch"]), idle: logged("idle", ["x"]) },
    steps:
      step("a", [["files", "read"]]) +
      step("b", [
        ["files", "write"],
        ["web", "fetch"],
      ]),
    models: [m1, m2],
    files: {
      ".telemachus/workflows/w.yaml": `name: Tools\ntransitions:\n  - { from: a, to: b }\nsteps:\n${step("a", [["files", "read"]])}${step(
        "b",
        [
          ["files", "write"],
          ["web", "fetch"],
        ],
      )}`,
    },
  });
  expect((await (await engine.startRun("w", {})).done).status).toBe("succeeded");
  expect(m1.calls[0]!.tools).toEqual(["files__read"]);
  expect(m2.calls[0]!.tools).toEqual(["files__write", "web__fetch"]);
  expect(
    started()
      .map(([label]) => label)
      .sort(),
  ).toEqual(["files", "web"]);
});

it("runs a declared tool call and refuses a call to an undeclared tool", async () => {
  const model = new ScriptedChatModel([
    call("files__read", { text: "hello" }),
    call("files__write", { text: "nope" }, "c2"),
    new AIMessage("finished"),
  ]);
  const engine = await setup({
    mcp: { files: logged("files", ["read", "write"]) },
    steps: step("a", [["files", "read"]]),
    models: [model],
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.status).toBe("succeeded");
  expect(record.outputs).toEqual({ a: "finished" });
  expect(record.events.filter((e) => e.type === "tool-call")).toMatchObject([
    { tool: "files__read", result: "hello" },
    { tool: "files__write", refused: true },
  ]);
  // The refusal was fed back to the model as a tool result.
  expect(String(model.calls[2]!.messages.at(-1)!.content)).toContain("not available to this Step");
});

it("shuts servers down when the Run succeeds", async () => {
  const engine = await setup({
    mcp: { files: logged("files", ["read"]) },
    steps: step("a", [["files", "read"]]),
    models: [new ScriptedChatModel([new AIMessage("ok")])],
  });
  await (
    await engine.startRun("w", {})
  ).done;
  const [[, pid]] = started() as [[string, string]];
  await vi.waitFor(() => expect(alive(Number(pid))).toBe(false));
});

it("shuts servers down when the Run fails", async () => {
  const engine = await setup({
    mcp: { files: logged("files", ["read"]) },
    steps: step("a", [["files", "read"]]),
    models: [new ScriptedChatModel([])], // exhausted script makes the model throw
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.status).toBe("failed");
  const [[, pid]] = started() as [[string, string]];
  await vi.waitFor(() => expect(alive(Number(pid))).toBe(false));
});

const SHELL_SERVER = readFileSync(new URL("../support/shell-mcp-server.mjs", import.meta.url), "utf8");
const shellServer = {
  mcp: { shell: { command: process.execPath, args: ["./server.mjs"] } },
  files: { "server.mjs": SHELL_SERVER },
};

it("starts servers in the Run's worktree, so their relative paths are the Run's own", async () => {
  const engine = await setup({
    ...shellServer,
    steps: step("a", [["shell", "sh"]]),
    models: [new ScriptedChatModel([call("shell__sh", { command: "pwd; echo hi > made.txt" }), new AIMessage("ok")])],
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.status).toBe("succeeded");
  const worktree = realpathSync(join(ws.dir, record.worktree!));
  expect(record.events.find((e) => e.type === "tool-call")).toMatchObject({
    result: expect.stringContaining(`${worktree}\n`),
  });
  expect(await engine.runDiff(record.id)).toContain("made.txt");
});

it("starts servers in the same worktree again when a paused Run goes on", async () => {
  const guarded = step("a", [["shell", "sh"]]) + step("b", [["shell", "sh"]]);
  const engine = await setup({
    ...shellServer,
    steps: guarded,
    models: [
      new ScriptedChatModel([new AIMessage("one")]),
      new ScriptedChatModel([call("shell__sh", { command: "pwd" }), new AIMessage("two")]),
    ],
    files: {
      ...shellServer.files,
      ".telemachus/workflows/w.yaml": `name: Tools\ntransitions:\n  - { from: a, to: b, guard: { type: operator-approval } }\nsteps:\n${guarded}`,
    },
  });
  const paused = await (await engine.startRun("w", {})).done;
  expect(paused.status).toBe("paused");
  const record = await (await engine.approveRun(paused.id)).done;
  expect(record.status).toBe("succeeded");
  expect(record.worktree).toBe(paused.worktree);
  expect(record.events.find((e) => e.type === "tool-call")).toMatchObject({
    result: expect.stringContaining(`${realpathSync(join(ws.dir, record.worktree!))}\n`),
  });
});

it("leaves no Run, worktree or branch behind when a server does not start", async () => {
  const engine = await setup({
    mcp: { broken: { command: process.execPath, args: ["-e", "process.exit(1)"] } },
    steps: step("a", [["broken", "read"]]),
    models: [],
  });
  await expect(engine.startRun("w", {})).rejects.toMatchObject({ code: "mcp-start-failed" });
  expect(await engine.listRuns()).toEqual([]);
  expect(readdirSync(join(ws.dir, ".telemachus/worktrees"))).toEqual([".gitignore"]);
  expect(execFileSync("git", ["branch", "--list", "telemachus/*"], { cwd: ws.dir, encoding: "utf8" })).toBe("");
});
