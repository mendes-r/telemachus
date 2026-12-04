import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openEngine, type Engine, type Inventory } from "../../src/engine/index.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

/** Opens an engine on a fixture Workspace and tracks the latest published Inventory. */
const start = async (files: Record<string, string>) => {
  ws = createFixtureWorkspace(files);
  engine = await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });
  const latest: { inventory?: Inventory; count: number } = { count: 0 };
  engine.onInventoryChange((i) => {
    latest.inventory = i;
    latest.count++;
  });
  return { engine, latest };
};

const until = async (pred: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error("timed out waiting for Inventory update");
    await new Promise((r) => setTimeout(r, 25));
  }
};
const write = (rel: string, content: string) => {
  mkdirSync(dirname(join(ws.dir, rel)), { recursive: true });
  writeFileSync(join(ws.dir, rel), content);
};
const skill = (name: string, body = "body") => `---\nname: ${name}\ndescription: d ${name}\n---\n${body}\n`;

describe("live Inventory refresh", () => {
  it("publishes a new Inventory when an AGENTS.md is added, changed and removed", async () => {
    const { latest } = await start({ "AGENTS.md": "one" });
    write("pkg/AGENTS.md", "added");
    await until(() => latest.inventory?.agentsMd.some((a) => a.path === "pkg/AGENTS.md") ?? false);
    write("AGENTS.md", "changed");
    await until(() => latest.inventory?.agentsMd.find((a) => a.path === "AGENTS.md")?.content === "changed");
    rmSync(join(ws.dir, "pkg/AGENTS.md"));
    await until(() => !latest.inventory!.agentsMd.some((a) => a.path === "pkg/AGENTS.md"));
  });

  it("recomputes skill conflicts as skill files change", async () => {
    const { latest } = await start({});
    write(".claude/skills/dup/SKILL.md", skill("dup", "a"));
    await until(() => latest.inventory?.skills.some((s) => s.name === "dup") ?? false);
    expect(latest.inventory!.conflicts).toEqual([]);
    write(".agents/skills/dup/SKILL.md", skill("dup", "different"));
    await until(() => (latest.inventory?.conflicts.length ?? 0) > 0);
    rmSync(join(ws.dir, ".agents/skills/dup"), { recursive: true });
    await until(() => latest.inventory!.conflicts.length === 0);
  });

  it("recomputes Skill Scripts, their problems and conflicts as files under scripts change", async () => {
    const { latest } = await start({
      ".claude/skills/dup/SKILL.md": skill("dup"),
      ".agents/skills/dup/SKILL.md": skill("dup"),
    });
    const claude = ".claude/skills/dup/scripts/go.sh";
    const agents = ".agents/skills/dup/scripts/go.sh";
    const scripts = () => latest.inventory?.skills.flatMap((s) => s.scripts.map((x) => x.path)) ?? [];

    write(claude, "#!/bin/sh\necho one\n");
    await until(() => latest.inventory?.problems.some((p) => p.path === claude) ?? false);
    chmodSync(join(ws.dir, claude), 0o755);
    await until(() => scripts().includes(claude) && latest.inventory!.problems.length === 0);

    write(agents, "#!/bin/sh\necho one\n");
    chmodSync(join(ws.dir, agents), 0o755);
    await until(() => scripts().length === 2 && latest.inventory!.conflicts.length === 0);
    write(agents, "#!/bin/sh\necho two\n");
    await until(() => latest.inventory!.conflicts.length === 1);
    rmSync(join(ws.dir, agents));
    rmSync(join(ws.dir, claude));
    await until(() => scripts().length === 0 && latest.inventory!.conflicts.length === 0);
  });

  it("recomputes MCP needs-setup when the config changes", async () => {
    const { latest } = await start({});
    const config = (extra: object) => JSON.stringify({ mcpServers: { s: { ...fixtureServer("t1"), ...extra } } });
    write(".mcp.json", config({ env: { KEY: "${SECRET_KEY}" } }));
    await until(() => latest.inventory?.mcpServers.some((m) => m.name === "s") ?? false);
    expect(latest.inventory!.mcpServers[0]!.status).toBe("needs-setup");
    write(".mcp.json", config({}));
    await until(() => latest.inventory?.mcpServers[0]?.status === "available");
  });

  it("leaves an Inventory taken earlier (as a started Run holds it) untouched", async () => {
    const { engine, latest } = await start({ "AGENTS.md": "before" });
    const taken = await engine.inventory();
    const frozen = JSON.stringify(taken);
    write("AGENTS.md", "after");
    await until(() => latest.inventory?.agentsMd[0]?.content === "after");
    expect(JSON.stringify(taken)).toBe(frozen);
    expect(taken.agentsMd[0]!.content).toBe("before");
  });

  it("stops publishing after close", async () => {
    const { engine, latest } = await start({});
    await engine.close();
    // A second engine on the same Workspace is the witness that the change was picked up.
    const witness = await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });
    let seen = false;
    witness.onInventoryChange((i) => (seen = i.agentsMd.some((a) => a.content === "x")));
    try {
      write("AGENTS.md", "x");
      await until(() => seen);
    } finally {
      await witness.close();
    }
    expect(latest.count).toBe(0);
  });
});
