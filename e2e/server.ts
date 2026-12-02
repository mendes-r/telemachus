// Test-only entry: serves the built UI over a fixture Workspace, with the scripted fake model (no API keys).
import { AIMessage } from "@langchain/core/messages";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { openEngine } from "../src/engine/index.js";
import { createApp } from "../src/server/app.js";
import { createFixtureWorkspace } from "../test/support/fixture-workspace.js";
import { ScriptedChatModel } from "../test/support/scripted-chat-model.js";

const ws = createFixtureWorkspace({
  ".telemachus/workflows/approved.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
});
writeFileSync(join(tmpdir(), "telemachus-e2e-workspace.txt"), ws.dir);

const model = new ScriptedChatModel([new AIMessage("Draft v1"), new AIMessage("published")]);
const engine = await openEngine({
  workspaceDir: ws.dir,
  env: { ANTHROPIC_API_KEY: "k" },
  chatModelFactory: () => model,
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
