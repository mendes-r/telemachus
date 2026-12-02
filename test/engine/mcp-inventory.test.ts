import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const inventory = async () =>
  (await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) })).inventory();
const json = (v: unknown) => JSON.stringify(v);

describe("Inventory: MCP servers", () => {
  it("lists a server from .mcp.json with where it was found and its tools", async () => {
    ws = createFixtureWorkspace({ ".mcp.json": json({ mcpServers: { files: fixtureServer("read", "write") } }) });
    const { mcpServers } = await inventory();
    expect(mcpServers).toHaveLength(1);
    expect(mcpServers[0]).toMatchObject({
      name: "files",
      status: "available",
      locations: [{ path: ".mcp.json" }],
      tools: [
        { name: "read", description: "Tool read" },
        { name: "write", description: "Tool write" },
      ],
    });
  });

  it("reads .cursor/mcp.json and .vscode/mcp.json too", async () => {
    ws = createFixtureWorkspace({
      ".cursor/mcp.json": json({ mcpServers: { a: fixtureServer("ta") } }),
      ".vscode/mcp.json": json({ servers: { b: fixtureServer("tb") } }),
    });
    const { mcpServers } = await inventory();
    expect(mcpServers.map((s) => [s.name, s.locations.map((l) => l.path), s.tools.map((t) => t.name)])).toEqual([
      ["a", [".cursor/mcp.json"], ["ta"]],
      ["b", [".vscode/mcp.json"], ["tb"]],
    ]);
  });

  it("marks servers using VS Code input variables as needs setup, with a reason, without starting them", async () => {
    ws = createFixtureWorkspace({
      ".vscode/mcp.json": json({
        inputs: [{ id: "token", type: "promptString" }],
        servers: { secret: { ...fixtureServer("x"), env: { TOKEN: "${input:token}" } } },
      }),
    });
    const { mcpServers } = await inventory();
    expect(mcpServers[0]).toMatchObject({ name: "secret", status: "needs-setup", tools: [] });
    expect(mcpServers[0]!.reason).toContain("${input:token}");
  });

  it("lists tools of a server whose ${NAME} and ${env:NAME} variables are available, and flags a missing one as needs setup", async () => {
    ws = createFixtureWorkspace({
      ".mcp.json": json({
        mcpServers: {
          ok: { ...fixtureServer("t"), env: { A: "${TOKEN_A}", B: "${env:TOKEN_B}" } },
          lacking: { ...fixtureServer("t"), env: { A: "${TOKEN_MISSING}" } },
        },
      }),
    });
    const engine = await openEngine({
      workspaceDir: ws.dir,
      env: { TOKEN_A: "a", TOKEN_B: "b" },
      chatModelFactory: () => new ScriptedChatModel([]),
    });
    const { mcpServers } = await engine.inventory();
    expect(mcpServers.find((s) => s.name === "ok")).toMatchObject({ status: "available", tools: [{ name: "t" }] });
    expect(mcpServers.find((s) => s.name === "lacking")).toMatchObject({ status: "needs-setup", tools: [] });
    expect(mcpServers.find((s) => s.name === "lacking")!.reason).toContain("TOKEN_MISSING");
  });

  it("flags the same name configured differently in two places as a conflict", async () => {
    ws = createFixtureWorkspace({
      ".mcp.json": json({ mcpServers: { dup: fixtureServer("one") } }),
      ".cursor/mcp.json": json({ mcpServers: { dup: fixtureServer("two") } }),
    });
    const { mcpServers } = await inventory();
    expect(mcpServers).toHaveLength(1);
    expect(mcpServers[0]).toMatchObject({ name: "dup", status: "conflict" });
    expect(mcpServers[0]!.locations.map((l) => l.path)).toEqual([".cursor/mcp.json", ".mcp.json"]);
    expect((await inventory()).conflicts).toEqual([
      { kind: "mcp-server", name: "dup", paths: [".cursor/mcp.json", ".mcp.json"] },
    ]);
  });

  it("merges identical definitions in two places without a conflict", async () => {
    const def = fixtureServer("one");
    ws = createFixtureWorkspace({
      ".mcp.json": json({ mcpServers: { same: def } }),
      ".vscode/mcp.json": json({ servers: { same: def } }),
    });
    const { mcpServers } = await inventory();
    expect(mcpServers).toHaveLength(1);
    expect(mcpServers[0]).toMatchObject({ status: "available" });
    expect(mcpServers[0]!.locations).toHaveLength(2);
  });

  it("reports a server that fails to start as a problem, not a crash", async () => {
    ws = createFixtureWorkspace({
      ".mcp.json": json({
        mcpServers: {
          broken: { command: process.execPath, args: ["-e", "process.exit(3)"] },
          fine: fixtureServer("ok"),
        },
      }),
    });
    const inv = await inventory();
    expect(inv.mcpServers.find((s) => s.name === "broken")).toMatchObject({ status: "failed", tools: [] });
    expect(inv.mcpServers.find((s) => s.name === "fine")).toMatchObject({ status: "available" });
    expect(inv.problems).toEqual([expect.objectContaining({ path: ".mcp.json" })]);
  });

  it("reports malformed config as a problem and leaves the Workspace untouched", async () => {
    ws = createFixtureWorkspace({ ".mcp.json": "{ not json" });
    const inv = await inventory();
    expect(inv.mcpServers).toEqual([]);
    expect(inv.problems).toEqual([expect.objectContaining({ path: ".mcp.json" })]);
    expect(execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: ws.dir }).toString()).toBe("");
  });
});
