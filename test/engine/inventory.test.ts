import { afterEach, describe, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const open = () => openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]) });

describe("Inventory: AGENTS.md discovery", () => {
  it("finds the root AGENTS.md with its content and location", async () => {
    ws = createFixtureWorkspace({ "AGENTS.md": "# Root rules\n" });
    const inventory = await (await open()).inventory();
    expect(inventory.agentsMd).toEqual([{ path: "AGENTS.md", content: "# Root rules\n" }]);
  });

  it("finds nested AGENTS.md files, sorted by path, ignoring node_modules and .git", async () => {
    ws = createFixtureWorkspace({
      "AGENTS.md": "root",
      "packages/api/AGENTS.md": "api",
      "docs/AGENTS.md": "docs",
      "node_modules/dep/AGENTS.md": "ignored",
      "README.md": "not an agents file",
    });
    const inventory = await (await open()).inventory();
    expect(inventory.agentsMd.map((a) => a.path)).toEqual(["AGENTS.md", "docs/AGENTS.md", "packages/api/AGENTS.md"]);
  });

  it("reports an empty Inventory for a Workspace without AGENTS.md", async () => {
    ws = createFixtureWorkspace({ "README.md": "hi" });
    expect((await (await open()).inventory()).agentsMd).toEqual([]);
  });

  it("writes nothing to the Workspace", async () => {
    ws = createFixtureWorkspace({ "AGENTS.md": "x" });
    const { execFileSync } = await import("node:child_process");
    const before = execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: ws.dir }).toString();
    await (await open()).inventory();
    const after = execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: ws.dir }).toString();
    expect(after).toBe(before);
    expect(after).toBe("");
  });
});
