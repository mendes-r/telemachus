// Test-only entry: serves the built UI over a fixture Workspace, with the scripted fake model (no API keys).
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { openEngine } from "../src/engine/index.js";
import { createApp } from "../src/server/app.js";
import { createFixtureWorkspace, fixtureServer } from "../test/support/fixture-workspace.js";
import { ScriptedChatModel, type ScriptItem } from "../test/support/scripted-chat-model.js";

const ws = createFixtureWorkspace(
  {
    ".claude/skills/lint/SKILL.md":
      "---\nname: lint\ndescription: Checks the code style.\n---\nRun the linter first.\n",
    ".claude/skills/release/SKILL.md": "---\nname: release\ndescription: Cuts a release.\n---\nTag, then publish.\n",
    ".claude/skills/release/scripts/tag.sh": "#!/bin/sh\n",
    ".mcp.json": JSON.stringify({
      mcpServers: {
        demo: fixtureServer("echo", "search"),
        locked: { command: "node", env: { TOKEN: "${E2E_MISSING_TOKEN}" } },
      },
    }),
    ".telemachus/workflows/approved.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
    // Its model answers with an Output that breaks the schema, and the Step pauses the Run when it runs out of attempts.
    ".telemachus/workflows/stuck.yaml": `
name: Stuck
steps:
  - id: a
    instruction: Extract.
    maxAttempts: 1
    onExhausted: pause
    model: { name: m-stuck }
    output: { type: json, schema: { type: object, properties: { title: { type: string } }, required: [title] } }
  - { id: b, instruction: Use it., model: { name: m } }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`,
    // Its model loads one of its skills, and asks for a skill and a Tool the Step doesn't declare.
    ".telemachus/workflows/skilled.yaml": `
name: Skilled
steps:
  - id: ship
    instruction: Release it.
    model: { name: m-skill }
    skills: { required: [release], available: [lint] }
    files: { write: false }
`,
    // Its review sends the first draft back, so a Run visits each of those Steps twice.
    ".telemachus/workflows/looped.yaml": `
name: Looped
steps:
  - { id: write, instruction: Write the piece., model: { name: m-loop } }
  - id: review
    instruction: Review the piece.
    model: { name: m-loop }
    output: { type: json, schema: { type: object, properties: { next: { type: string } }, required: [next] } }
  - { id: ship, instruction: Ship it., model: { name: m-loop } }
transitions:
  - { from: write, to: review }
  - { from: review, to: write }
  - { from: review, to: ship }
`,
  },
  { executable: [".claude/skills/release/scripts/tag.sh"] },
);
// Named by port, so runs side by side don't read each other's Workspace.
writeFileSync(join(tmpdir(), `telemachus-e2e-workspace-${process.env.PORT ?? 4173}.txt`), ws.dir);

// The specs share these models and start any number of Runs, so each reply depends only on what is asked.
const repeating = (reply: ScriptItem) => new ScriptedChatModel(Array<ScriptItem>(1000).fill(reply));
const model = repeating(
  (messages) => new AIMessage(messages.some((m) => String(m.content).includes("Publish.")) ? "published" : "Draft v1"),
);
const stuck = repeating(
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { title: 42 }, id: "t" }] }),
);
const loop = repeating((messages) => {
  const asked = messages.map((m) => String(m.content)).join("\n");
  if (asked.includes("Review the piece."))
    return new AIMessageChunk({
      content: "",
      tool_calls: [{ name: "extract", args: { next: asked.includes("Second draft") ? "ship" : "write" }, id: "t" }],
    });
  if (asked.includes("Ship it.")) return new AIMessage("shipped");
  return new AIMessage(asked.includes('"next"') && asked.includes('"write"') ? "Second draft" : "First draft");
});
const skilled = repeating((messages) =>
  messages.some((m) => m.getType() === "tool")
    ? new AIMessage("released")
    : new AIMessageChunk({
        content: "",
        tool_calls: [
          { name: "load_skill", args: { name: "deploy" }, id: "s" },
          { name: "run_command", args: { command: "true" }, id: "c" },
        ],
      }),
);
const engine = await openEngine({
  workspaceDir: ws.dir,
  env: { ANTHROPIC_API_KEY: "k" },
  chatModelFactory: (spec) =>
    spec.model === "m-stuck" ? stuck : spec.model === "m-loop" ? loop : spec.model === "m-skill" ? skilled : model,
});
const app = createApp(engine);
const root = join(process.cwd(), "dist", "ui");
app.use("/*", serveStatic({ root: "dist/ui" }));
app.get("*", (c) => c.html(readFileSync(join(root, "index.html"), "utf8")));

const port = Number(process.env.PORT ?? 4173);
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () =>
  console.log(`e2e server on ${port}, Workspace ${ws.dir}`),
);
const stop = () => server.close(() => (ws.cleanup(), process.exit(0)));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
