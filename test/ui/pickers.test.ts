import { describe, expect, it } from "vitest";
import {
  mcpToolOptions,
  modelOnProviderSwitch,
  modelWarning,
  providerOptions,
  skillOptions,
} from "../../src/ui/editor/pickers.js";
import type { Inventory, ProviderInfo } from "../../src/engine/index.js";

const skill = (name: string) => ({
  kind: "skill" as const,
  name,
  description: `${name} desc`,
  location: ".claude/skills",
  path: `.claude/skills/${name}/SKILL.md`,
  content: "x",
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

describe("providerOptions", () => {
  const info = (id: string, usable: boolean, problem?: string) =>
    ({
      id,
      label: `${id} · ${id === "openai" ? "API" : "subscription (SDK)"}`,
      kind: id === "openai" ? "api" : "subscription",
      usable,
      problem,
      models: [],
    }) as unknown as ProviderInfo;
  const list = [info("openai", true), info("copilot", false, "Run `gh auth login`.")];
  const copilotLabel = "copilot · subscription (SDK) (unavailable: Run `gh auth login`.)";
  const copilotCurrentLabel = "copilot · subscription (SDK) (current, unavailable: Run `gh auth login`.)";

  it("labels each Provider from the server and greys out an unusable one with its reason", () => {
    expect(providerOptions(list, "openai")).toEqual([
      { value: "openai", label: "openai · API", disabled: false },
      { value: "copilot", label: copilotLabel, disabled: true },
    ]);
  });

  it("keeps an unusable Provider a Step already names selectable and flags it", () => {
    expect(providerOptions(list, "copilot")[1]).toEqual({
      value: "copilot",
      label: copilotCurrentLabel,
      disabled: false,
    });
  });

  it("shows a loading state, not a bare id, until the list has loaded", () => {
    expect(providerOptions(undefined, "openai")).toEqual([
      { value: "openai", label: "Loading Providers…", disabled: false },
    ]);
  });
});

describe("modelOnProviderSwitch", () => {
  const withModels = (id: string, ids: string[]) =>
    ({ id, models: ids.map((m) => ({ id: m, name: m })) }) as unknown as ProviderInfo;
  const list = [withModels("anthropic", ["claude-a", "claude-b"]), withModels("azure-openai", [])];

  it("picks the new Provider's first model when the current name is not in its list", () => {
    expect(modelOnProviderSwitch(list, "anthropic", "gpt-4o")).toBe("claude-a");
  });

  it("keeps the current name when the new list has it", () => {
    expect(modelOnProviderSwitch(list, "anthropic", "claude-b")).toBe("claude-b");
  });

  it("clears the name for a Provider without a list, so another Provider's name is not left behind", () => {
    expect(modelOnProviderSwitch(list, "azure-openai", "gpt-4o")).toBe("");
  });

  it("keeps the name before the lists have loaded", () => {
    expect(modelOnProviderSwitch(undefined, "anthropic", "x")).toBe("x");
  });
});

describe("modelWarning", () => {
  const info = (p: Partial<ProviderInfo> & { id: string }) =>
    ({ usable: true, models: [], ...p }) as unknown as ProviderInfo;
  const list = [
    info({ id: "anthropic", models: [{ id: "claude-a", name: "A" }] as ProviderInfo["models"] }),
    info({ id: "azure-openai" }),
    info({ id: "copilot", usable: false, problem: "Run gh auth login", models: [] }),
  ];

  it("says nothing for a model the Provider lists", () => {
    expect(modelWarning(list, "anthropic", "claude-a")).toBeUndefined();
  });

  it("warns that a model the Provider does not list is not offered", () => {
    expect(modelWarning(list, "anthropic", "old-model")).toBe("old-model is not offered by anthropic.");
  });

  it("names the Provider's problem instead of the model when it can't be used", () => {
    expect(modelWarning(list, "copilot", "gpt-5")).toBe("Run gh auth login");
  });

  it("never warns about the name for a Provider with no list, before the lists load, or for an empty name", () => {
    expect(modelWarning(list, "azure-openai", "my-deployment")).toBeUndefined();
    expect(modelWarning(undefined, "anthropic", "x")).toBeUndefined();
    expect(modelWarning(list, "anthropic", "")).toBeUndefined();
  });
});
