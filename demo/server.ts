// Demo entry: a copy of demo/workspace as a throwaway git repo, the built UI, and a rule-based
// stand-in model (model.ts), so the demo needs no API keys. Its MCP servers are real (.mcp.json).
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { claudeCodeHost, openEngine } from "../src/engine/index.js";
import { createApp } from "../src/server/app.js";
import { DemoModel } from "./model.js";

// realpath: the macOS tmpdir is a symlink, and the filesystem MCP server compares real paths.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "telemachus-demo-")));
cpSync(join(process.cwd(), "demo", "workspace"), dir, { recursive: true });
// The MCP servers need absolute paths, which are only known once the copy exists.
for (const file of [".mcp.json", ".telemachus/workflows/release-notes.yaml"]) {
  const path = join(dir, file);
  writeFileSync(path, readFileSync(path, "utf8").replaceAll("__WORKSPACE__", dir));
}
const git = (...a: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", ...a], { cwd: dir, stdio: "pipe" });
git("init", "-b", "main");
git("add", "-A");
git("commit", "-m", "demo workspace");

const engine = await openEngine({
  workspaceDir: dir,
  env: { ANTHROPIC_API_KEY: "demo" },
  // Slow enough to watch, and to see the two Parallel Paths work at the same time.
  chatModelFactory: () => new DemoModel({ delayMs: 1000 }),
  // Only so the Provider picker can offer claude-code. A Step or a Guide that uses it runs on your own Claude Code
  // login, not on the stand-in model.
  hosts: { "claude-code": claudeCodeHost() },
});
const app = createApp(engine);
const root = join(process.cwd(), "dist", "ui");
app.use("/*", serveStatic({ root: "dist/ui" }));
app.get("*", (c) => c.html(readFileSync(join(root, "index.html"), "utf8")));

const port = Number(process.env.PORT ?? 4300);
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.log(`\nTelemachus demo: http://localhost:${port}\nWorkspace (temporary copy): ${dir}\nCtrl+C to stop.\n`);
});
let stopping = false;
const stop = () => {
  // Once only: another Ctrl+C must not add another close listener. The browser's live-update stream would keep
  // `close` waiting, so open connections are dropped.
  if (stopping) return;
  stopping = true;
  server.close(() => (rmSync(dir, { recursive: true, force: true }), process.exit(0)));
  (server as { closeAllConnections?: () => void }).closeAllConnections?.();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
