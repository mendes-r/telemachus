// Installs Telemachus the way a user does, from the packed tarball into an empty folder, and starts it on a fresh
// Workspace: the bin answers --version, the UI and API are served, and a request for another hostname is refused.
// Run with `npm run smoke:packed`. Cross-platform: CI runs it on Linux, macOS and Windows.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "telemachus-packed-"));
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" })
    .toString()
    .trim();
const fail = (message) => {
  console.error(`packed smoke: ${message}`);
  process.exitCode = 1;
};

let server;
try {
  const packDir = join(root, "pack");
  const installDir = join(root, "install");
  const workspace = join(root, "workspace");
  for (const d of [packDir, installDir, workspace]) mkdirSync(d);

  run("npm", ["pack", "--pack-destination", packDir]);
  const tarball = join(packDir, readdirSync(packDir)[0]);
  run("npm", ["init", "-y"], installDir);
  run("npm", ["install", tarball], installDir);
  const cli = join(installDir, "node_modules", "telemachus", "dist", "cli.js");

  const version = run("npm", ["exec", "--", "telemachus", "--version"], installDir);
  if (!/^\d+\.\d+\.\d+/.test(version)) fail(`--version printed "${version}"`);

  run("git", ["init", "-q"], workspace);
  run("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"], workspace);

  const port = 4399;
  server = spawn(process.execPath, [cli], {
    cwd: workspace,
    env: { ...process.env, PORT: String(port), TELEMACHUS_NO_OPEN: "1" },
    stdio: "inherit",
  });
  const base = `http://127.0.0.1:${port}`;
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    page = await fetch(base).then(
      (r) => (r.ok ? r.text() : undefined),
      () => undefined,
    );
    if (!page) await new Promise((r) => setTimeout(r, 500));
  }
  if (!page?.includes("<title>Telemachus</title>")) fail("the UI was not served");
  const providers = await fetch(`${base}/api/providers`);
  if (providers.status !== 200) fail(`/api/providers answered ${providers.status}`);
  // fetch drops a custom Host header, so this one goes through node:http, which sends it.
  const rebound = await new Promise((resolve, reject) =>
    request(`${base}/api/inventory`, { headers: { host: `evil.example:${port}` } }, (r) => resolve(r.statusCode))
      .on("error", reject)
      .end(),
  );
  if (rebound !== 403) fail(`a request for another hostname answered ${rebound}`);
  if (!process.exitCode) console.log(`packed smoke: telemachus ${version} installed and served`);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  server?.kill();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
