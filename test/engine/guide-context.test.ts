import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type GuideQuestion } from "../../src/engine/index.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";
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
  ws = createFixtureWorkspace(files);
  const model = new ScriptedChatModel([new AIMessage("So.")]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k", ...env },
    chatModelFactory: () => model,
  });
  await engine.askGuide({
    model: { provider: "anthropic", name: "m" },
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
const open = { state: "open", id: "release", draft, unsaved: false, problems: [] } as const;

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

  it("keeps back why an MCP server failed to start, which can quote what it was started with", async () => {
    const failed =
      'Step "gather" uses MCP server "tracker", which is failed: 401 from https://x.test/?token=s3cret\nmore';
    const needsSetup = 'Step "gather" uses MCP server "wiki", which needs setup: Missing secret WIKI_TOKEN.';
    const { system } = await sent({
      ...open,
      problems: [
        { rule: "mcp-server-unavailable", message: failed },
        { rule: "mcp-needs-setup", message: needsSetup },
      ],
    });

    expect(system).not.toContain("s3cret");
    expect(system).toContain('- Step "gather" uses MCP server "tracker", which is failed (');
    expect(system).toContain(needsSetup);
  });
});
