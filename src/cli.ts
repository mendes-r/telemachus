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
  defaultSettingsFile,
  openEngine,
  openEnvironment,
} from "./engine/index.js";
import { parseCliArgs, USAGE, workspaceProblem } from "./cli-args.js";
import { createApp } from "./server/app.js";

const here = dirname(fileURLToPath(import.meta.url));
const uiDir = [join(here, "ui"), join(here, "..", "dist", "ui")].find((d) => existsSync(d));

const request = parseCliArgs(process.argv.slice(2), process.cwd());
if (request.kind === "help") {
  process.stdout.write(USAGE);
  process.exit(0);
}
if (request.kind === "version") {
  // package.json sits one folder up both from dist/cli.js and from src/cli.ts.
  console.log((JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { version: string }).version);
  process.exit(0);
}
if (request.kind === "error") {
  process.stderr.write(`${request.message}\n\n${USAGE}`);
  process.exit(2);
}
const { workspaceDir } = request;
const problem = workspaceProblem(workspaceDir);
if (problem) {
  console.error(problem);
  process.exit(1);
}

// One environment for every Provider: the shell, then this machine's Connections, then the Workspace's `.env`.
const environment = openEnvironment({ workspaceDir, settingsFile: defaultSettingsFile() });
const env = environment.values;
const tracerProvider = createTracerProvider(env);
const engine = await openEngine({
  tracerProvider,
  workspaceDir,
  environment,
  chatModelFactory: (spec) => createChatModel(spec, env),
  hosts: { "claude-code": claudeCodeHost({ env }), copilot: createCopilotHost({ env }) },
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
const shutDown = () => {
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
};
// Ctrl-C, being told to stop, and the terminal closing: exiting is what ends the commands Runs still have going.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, shutDown);
