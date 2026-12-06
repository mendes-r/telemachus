// Test-only entry: serves the built UI over a fixture Workspace, with the scripted fake model (no API keys).
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { openEngine, type SessionRequest } from "../src/engine/index.js";
import { createApp } from "../src/server/app.js";
import { FakeHost } from "../test/support/fake-host.js";
import { createFixtureWorkspace } from "../test/support/fixture-workspace.js";
import { ScriptedChatModel } from "../test/support/scripted-chat-model.js";

const ws = createFixtureWorkspace({
  ".claude/skills/house-style/SKILL.md": `---
name: house-style
description: How we write
---

Write short sentences.
`,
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
  // Its Step asks the Operator a question and waits for the answer.
  ".telemachus/workflows/asking.yaml": `
name: Asking
steps:
  - { id: only, instruction: Ask first., questions: true, model: { provider: claude-code, name: m } }
`,
  // Its Step asks too, but the Operator stops answering while it waits.
  ".telemachus/workflows/unattended.yaml": `
name: Unattended
steps:
  - { id: only, instruction: Ask later., questions: true, model: { provider: claude-code, name: m } }
`,
  // Its Operator is away for the first Step, comes back while the Run waits for approval, and answers the second.
  ".telemachus/workflows/handover.yaml": `
name: Handover
steps:
  - { id: first, instruction: Handover one., questions: true, model: { provider: claude-code, name: m } }
  - { id: second, instruction: Handover two., questions: true, model: { provider: claude-code, name: m } }
transitions:
  - { from: first, to: second, guard: { type: operator-approval } }
`,
  // Two Steps: the first loads a skill and finishes, the second asks a question, for the Run panel.
  ".telemachus/workflows/panelled.yaml": `
name: Panelled
steps:
  - { id: outline, instruction: Panel outline., skills: { required: [house-style] }, model: { provider: claude-code, name: m } }
  - { id: write, instruction: Panel write., questions: true, model: { provider: claude-code, name: m } }
transitions:
  - { from: outline, to: write }
`,
  // Its subscription Provider reaches its limit once.
  ".telemachus/workflows/limited.yaml": `
name: Limited
steps:
  - { id: only, instruction: Work., model: { provider: claude-code, name: m } }
`,
});
writeFileSync(join(tmpdir(), "telemachus-e2e-workspace.txt"), ws.dir);

const model = new ScriptedChatModel([new AIMessage("Draft v1"), new AIMessage("published")]);
const stuck = new ScriptedChatModel([
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { title: 42 }, id: "t" }] }),
]);
const limited = new FakeHost([
  { limit: { reason: "Five-hour limit reached", resetsAt: "2030-01-01T10:00:00.000Z" } },
  { text: "Done after the reset." },
]);
const asking = new FakeHost([
  { calls: [{ name: "ask_operator", args: { question: "Which version should the notes name?" } }] },
  { text: "Notes name the answer." },
]);
const unattended = new FakeHost([
  { calls: [{ name: "ask_operator", args: { question: "Which colour?" } }] },
  { calls: [{ name: "ask_operator", args: { question: "And which size?" } }] },
  { text: "Assumed blue." },
]);
const handover = new FakeHost([
  { calls: [{ name: "ask_operator", args: { question: "Which shade?" } }] },
  { text: "Assumed teal." },
  { calls: [{ name: "ask_operator", args: { question: "Which font?" } }] },
  { text: "Font answered." },
]);
const panelled = new FakeHost([
  { text: "The outline." },
  { calls: [{ name: "ask_operator", args: { question: "Which tone?" } }] },
  { text: "Written plainly." },
]);
const startLimited = limited.startSession.bind(limited);
const claudeCode = Object.assign(limited, {
  // The Asking Workflow gets its own script; every other Workflow runs on the limit script.
  startSession: (request: SessionRequest) =>
    request.systemPrompt.includes("Ask first.")
      ? asking.startSession(request)
      : request.systemPrompt.includes("Ask later.")
        ? unattended.startSession(request)
        : request.systemPrompt.includes("Panel ")
          ? panelled.startSession(request)
          : request.systemPrompt.includes("Handover")
            ? handover.startSession(request)
            : startLimited(request),
  status: async () => ({
    models: [
      { id: "fake-opus", name: "Fake Opus" },
      { id: "fake-sonnet", name: "Fake Sonnet" },
    ],
  }),
});
const copilot = Object.assign(new FakeHost([]), {
  status: async () => ({ problem: "Copilot is not signed in. Run `gh auth login`.", models: [] }),
});
// The API Providers' model lists: Anthropic answers, Ollama is down.
const lists = async (url: string | URL | Request) => {
  if (String(url).includes("api.anthropic.com"))
    return Response.json({ data: [{ id: "fake-haiku", display_name: "Fake Haiku" }, { id: "fake-claude" }] });
  throw new Error("connection refused");
};
const engine = await openEngine({
  fetch: lists as typeof fetch,
  hosts: { "claude-code": claudeCode, copilot },
  workspaceDir: ws.dir,
  env: { ANTHROPIC_API_KEY: "k", AZURE_OPENAI_API_KEY: "k" },
  chatModelFactory: (spec) => (spec.model === "m-stuck" ? stuck : model),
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
