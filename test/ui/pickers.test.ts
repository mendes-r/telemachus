import { describe, expect, it } from "vitest";
import { mcpToolOptions, skillOptions } from "../../src/ui/editor/pickers.js";
import type { Inventory } from "../../src/engine/index.js";

const skill = (name: string) => ({
  kind: "skill" as const,
  name,
  description: `${name} desc`,
  location: ".claude/skills",
  path: `.claude/skills/${name}/SKILL.md`,
  content: "x",
  scripts: [],
});
const inv: Inventory = {
  agentsMd: [],
  skills: [skill("lint"), skill("deploy")],
  mcpServers: [
    {
      name: "git",
      status: "available",
      locations: [{ path: ".mcp.json" }],
      tools: [
        { name: "log", description: "" },
        { name: "diff", description: "" },
      ],
    },
    { name: "db", status: "needs-setup", locations: [{ path: ".mcp.json" }], tools: [], reason: "Uses ${TOKEN}" },
    { name: "web", status: "conflict", locations: [{ path: ".mcp.json" }], tools: [], reason: "differs" },
  ],
  conflicts: [{ kind: "skill", name: "deploy", paths: ["a", "b"] }],
  problems: [],
};

describe("picker options", () => {
  it("lists only Inventory skills, flagging conflicts", () => {
    expect(skillOptions(inv)).toEqual([
      { name: "deploy", description: "deploy desc", conflict: true },
      { name: "lint", description: "lint desc", conflict: false },
    ]);
  });

  it("lists MCP tools of every server, with status visible and only available tools selectable", () => {
    const opts = mcpToolOptions(inv);
    expect(opts.filter((o) => o.server === "git").map((o) => [o.tool, o.selectable, o.status])).toEqual([
      ["diff", true, "available"],
      ["log", true, "available"],
    ]);
    expect(opts.find((o) => o.server === "db")).toMatchObject({
      tool: null,
      selectable: false,
      status: "needs-setup",
      note: "Uses ${TOKEN}",
    });
    expect(opts.find((o) => o.server === "web")).toMatchObject({ selectable: false, status: "conflict" });
  });
});
