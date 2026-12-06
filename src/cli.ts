#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import open from "open";
import {
  claudeCodeHost,
  createChatModel,
  createCopilotHost,
  createTracerProvider,
  loadWorkspaceEnv,
  openEngine,
} from "./engine/index.js";
import { createApp } from "./server/app.js";

const here = dirname(fileURLToPath(import.meta.url));
const uiDir = [join(here, "ui"), join(here, "..", "dist", "ui")].find((d) => existsSync(d));

const env = loadWorkspaceEnv(process.cwd());
const tracerProvider = createTracerProvider(env);
const engine = await openEngine({
  tracerProvider,
  workspaceDir: process.cwd(),
  env,
  chatModelFactory: (spec) => createChatModel(spec, env),
  hosts: { "claude-code": claudeCodeHost(), copilot: createCopilotHost() },
});

const app = createApp(engine);
if (uiDir) {
  const root = uiDir;
  app.use("/*", serveStatic({ root: relative(process.cwd(), root) }));
  app.get("*", (c) => c.html(readFileSync(join(root, "index.html"), "utf8")));
} else {
  app.get("/", (c) => c.text("Telemachus UI is not built. Run `npm run build`.", 503));
}

const port = Number(process.env.PORT ?? 0);
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, (info) => {
  const url = `http://localhost:${info.port}`;
  console.log(`Telemachus running at ${url} (Workspace: ${engine.workspaceDir})`);
  if (!process.env.TELEMACHUS_NO_OPEN) void open(url);
});
let stopping = false;
process.on("SIGINT", () => {
  // Once only, and open connections (the browser's live-update stream) are dropped, or `close` never finishes.
  if (stopping) return;
  stopping = true;
  server.close(
    () =>
      void engine
        .close()
        .then(() => tracerProvider?.shutdown())
        .finally(() => process.exit(0)),
  );
  (server as { closeAllConnections?: () => void }).closeAllConnections?.();
});
