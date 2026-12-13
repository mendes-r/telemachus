import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { createCopilotHost, openEngine, type Engine, type GuideQuestion } from "../../src/engine/index.js";
import { openWorkflow } from "../../src/ui/guide/open-workflow.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

/** Puts one question to the Guide and returns the system prompt and the message the model was sent. */
async function sent(
  workflow: GuideQuestion["workflow"],
  { files = {}, env = {} }: { files?: Record<string, string>; env?: Record<string, string> } = {},
) {
  ws = createFixtureWorkspace({ ...GUIDE_PROFILES, ...files });
  const model = new ScriptedChatModel([new AIMessage("So.")]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k", ...env },
    chatModelFactory: () => model,
  });
  await engine.askGuide({
    model: "anthropic",
    messages: [{ role: "designer", text: "Why can't this run?" }],
    workflow,
  });
  expect(model.calls[0].tools).toEqual([]);
  const [system, question] = model.calls[0].messages.map((m) => String(m.content));
  return { system, question };
}

const draft = {
  name: "Release notes",
  layout: { gather: { x: 123456, y: 0 } },
  steps: [{ id: "gather", instruction: "Collect the merged changes.", model: { provider: "anthropic", name: "m" } }],
};
const open = { state: "open", id: "release", draft, unsaved: false, check: "done", problems: [] } as const;

describe("what the Guide is told is in the Workspace", () => {
  const files = {
    "AGENTS.md": "AGENTS-MARKER",
    "src/secret.ts": "SOURCE-MARKER",
    ".claude/skills/house-style/SKILL.md": "---\nname: house-style\ndescription: How we write\n---\n\nBODY-MARKER\n",
    ".mcp.json": JSON.stringify({
      mcpServers: {
        tracker: { ...fixtureServer("search"), env: { TOKEN: "${TRACKER_TOKEN}", LITERAL: "LITERAL-MARKER" } },
        wiki: { ...fixtureServer("read"), env: { TOKEN: "${WIKI_TOKEN}" } },
      },
    }),
    ".env": "TRACKER_TOKEN=DOTENV-MARKER\n",
  };

  it("is the names and descriptions of its skills and MCP tools, and nothing else of it", async () => {
    const { system, question } = await sent(undefined, { files, env: { TRACKER_TOKEN: "DOTENV-MARKER" } });

    expect(system).toContain("- house-style: How we write");
    expect(system).toContain('- tool "search" of MCP server "tracker": Tool search');
    // A server that can't be started has no tools to name, and its reason is left out.
    expect(system).toContain('- MCP server "wiki": its tools are unknown (needs-setup)');
    expect(system + question).not.toMatch(/MARKER|WIKI_TOKEN|SKILL\.md|fixture-mcp-server/);
  });

  it("says so when there are none", async () => {
    const { system } = await sent(undefined);
    expect(system).toContain("Skills:\n- none");
    expect(system).toContain("MCP tools:\n- none");
  });
});

describe("what the Guide is told is open", () => {
  it("is the draft as the editor holds it, without where the canvas draws it", async () => {
    const { system, question } = await sent({ ...open, problems: [] });

    expect(system).toContain('The Workflow "release" is open');
    expect(system).toContain("name: Release notes");
    expect(system).toContain("instruction: Collect the merged changes.");
    expect(system).not.toContain("123456");
    expect(system).toContain("The editor lists no problems.");
    expect(question).toBe("Why can't this run?");
  });

  it("includes the problems the editor lists, saying they don't cover unsaved edits", async () => {
    const { system } = await sent({
      ...open,
      unsaved: true,
      problems: [{ rule: "missing-instruction", message: 'Step "gather" has no instruction: write what it should do' }],
    });

    expect(system).toContain('- Step "gather" has no instruction: write what it should do');
    expect(system).not.toContain("lists no problems");
    expect(system).toContain("found in the file as last saved");
  });

  it.each([
    ["pending", "has not yet been checked for problems"],
    ["failed", "couldn't check this Workflow for problems"],
  ] as const)("does not claim there are no problems while the check is %s", async (check, said) => {
    const { system } = await sent({ ...open, check, problems: [] });

    expect(system).toContain(said);
    expect(system).not.toContain("lists no problems");
  });

  it("leaves out problems found before the last Save, which have not been checked again", async () => {
    const { system } = await sent({
      ...open,
      check: "pending",
      problems: [{ rule: "missing-instruction", message: "STALE-PROBLEM" }],
    });
    expect(system).not.toContain("STALE-PROBLEM");
  });

  it("makes no such caveat when everything is saved", async () => {
    const { system } = await sent({ ...open, problems: [] });
    expect(system).not.toContain("last saved");
  });

  it("is that nothing is open, when nothing is", async () => {
    const { system } = await sent(undefined);
    expect(system).toContain("No Workflow is open.");
  });

  it("is that the file is not a valid Workflow, with why", async () => {
    const { system } = await sent({
      state: "invalid-file",
      id: "broken",
      problems: ["steps: Required"],
    });

    expect(system).toContain('"broken" is open, but its file is not a valid Workflow');
    expect(system).toContain("- steps: Required");
    expect(system).not.toContain("No Workflow is open.");
  });
});

// Through real validation, so that rewording it can't silently let the quoted text through.
describe("what a listed problem quotes from outside the Workflow", () => {
  const model = { provider: "anthropic", name: "m" };
  const step = (id: string, server: string) => ({
    id,
    instruction: "Look.",
    model,
    mcpTools: [{ server, tool: "search" }],
  });
  const files = {
    ".mcp.json": JSON.stringify({
      mcpServers: {
        // Syntax Telemachus can't resolve, which validation quotes: here, a default value written into the config.
        unresolved: { command: "node", env: { TOKEN: "${TOKEN:-sk-live-abc}" } },
        unset: { command: "node", env: { TOKEN: "${NAME_FROM_CONFIG}" } },
        // Fails to start, and its error says what it was started with.
        down: { command: "${DOWN_COMMAND}" },
      },
    }),
  };
  const quoted = ["sk-live-abc", "NAME_FROM_CONFIG", "DOTENV-MARKER", "HOST-ERROR-MARKER"];

  it("is shown in the editor and never sent to the model", async () => {
    ws = createFixtureWorkspace(files);
    const chat = new ScriptedChatModel([new AIMessage("So.")]);
    const copilot = createCopilotHost({
      createClient: () => Promise.reject(new Error("401 for token HOST-ERROR-MARKER")),
      ghToken: async () => undefined,
    });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k", DOWN_COMMAND: "/no/such/DOTENV-MARKER" },
      chatModelFactory: () => chat,
      hosts: { copilot },
    });
    const entry = await engine.saveWorkflow("release", {
      name: "Release notes",
      steps: [
        step("a", "unresolved"),
        step("b", "unset"),
        step("c", "down"),
        { id: "d", instruction: "Look.", model: { provider: "copilot", name: "m" } },
      ],
      transitions: [
        { from: "a", to: "b" },
        { from: "b", to: "c" },
        { from: "c", to: "d" },
      ],
    });
    const { problems } = (await engine.validateWorkflow("release"))!;
    // The Designer is still told all of it.
    for (const text of quoted) expect(entry.problems!.join("\n")).toContain(text);

    const workflow = openWorkflow({
      id: "release",
      draft: entry.workflow!,
      dirty: false,
      check: "done",
      problems,
      entry,
    });
    await engine.askGuide({
      // Written by the save above, for the Steps' own Provider and model.
      model: "Anthropic · m",
      messages: [{ role: "designer", text: "Why can't this run?" }],
      // As it crosses from the browser.
      workflow: JSON.parse(JSON.stringify(workflow)),
    });

    const sentToModel = chat.calls[0].messages.map((m) => String(m.content)).join("\n");
    for (const text of quoted) expect(sentToModel).not.toContain(text);
    expect(sentToModel).toContain('- Step "a" uses MCP server "unresolved", which needs setup (the editor says why)');
    expect(sentToModel).toContain('- Step "b" uses MCP server "unset", which needs setup (the editor says why)');
    expect(sentToModel).toContain('- Step "c" uses MCP server "down", which is failed (the editor says why)');
    expect(sentToModel).toMatch(
      /- Step "d" uses Model Profile "Copilot · [^"]+", which can't be used: Copilot is not signed in.*\(the editor says why\)/,
    );
  });
});
