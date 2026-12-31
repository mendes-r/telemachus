/**
 * The parts of Trial Confinement that run on any machine: the filtering proxy, what `bwrap` is asked for and the
 * forwarder inside it. What the sandbox itself holds back is in benchmark-confinement.test.ts.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startProxy } from "../../src/engine/confinement-proxy.js";
import { bubblewrapArgs, FORWARDER, systemSandbox } from "../../src/engine/confinement.js";
import { BENCHMARK, benchmarkWorkspace } from "../support/benchmark-fixture.js";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

/** A web server of this machine that answers with the Host it was asked for. */
async function serve() {
  const server = createServer((asked, response) => response.end(`host ${asked.headers.host}`));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closing.push(() => new Promise((done) => server.close(done)));
  return (server.address() as AddressInfo).port;
}

async function proxy(hosts: string[]) {
  const made = await startProxy(hosts, { host: "127.0.0.1", port: 0 });
  closing.push(made.close);
  return made.port;
}

/** Asks the proxy for a URL, as a program given `HTTP_PROXY` does. */
const through = (port: number, url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: string }>((done, failed) => {
    request({ host: "127.0.0.1", port, path: url, headers }, (response) => {
      let body = "";
      response.on("data", (b) => (body += b));
      response.on("end", () => done({ status: response.statusCode!, body }));
    })
      .on("error", failed)
      .end();
  });

/** Asks the proxy for a tunnel, as a program does for HTTPS, and returns the status it answers with. */
const tunnel = (port: number, target: string) =>
  new Promise<number>((done, failed) => {
    const asked = request({ host: "127.0.0.1", port, method: "CONNECT", path: target });
    asked.on("connect", (response, socket) => {
      socket.destroy();
      done(response.statusCode!);
    });
    asked.on("error", failed);
    asked.end();
  });

describe("the filtering proxy", () => {
  it("passes on a request to a listed host and port, and refuses every other", async () => {
    const [listed, other] = [await serve(), await serve()];
    const port = await proxy([`127.0.0.1:${listed}`]);

    expect(await through(port, `http://127.0.0.1:${listed}/`)).toMatchObject({ status: 200 });
    expect(await through(port, `http://127.0.0.1:${other}/`)).toMatchObject({ status: 403 });
    expect(await through(port, `http://localhost:${listed}/`)).toMatchObject({ status: 403 });
    expect(await tunnel(port, `127.0.0.1:${listed}`)).toBe(200);
    expect(await tunnel(port, `127.0.0.1:${other}`)).toBe(403);
  });

  it("asks the host it checked, whatever the Host header says", async () => {
    const listed = await serve();
    const port = await proxy(["127.0.0.1"]);

    const { body } = await through(port, `http://127.0.0.1:${listed}/`, { host: "elsewhere.example" });

    expect(body).toBe(`host 127.0.0.1:${listed}`);
  });

  it("takes a host listed without a port on any port, whatever the case it is written in", async () => {
    const listed = await serve();
    const port = await proxy(["LocalHost"]);

    expect(await through(port, `http://localhost:${listed}/`)).toMatchObject({ status: 200 });
    expect(await through(port, `http://127.0.0.1:${listed}/`)).toMatchObject({ status: 403 });
  });
});

it.each([
  ["allowedHosts: ['https://registry.npmjs.org']", "allowedHosts"],
  ["allowedHosts: ['*']", "allowedHosts"],
  ["allowedEnv: ['A=b']", "allowedEnv"],
  ["timeLimitMinutes: 0", "timeLimitMinutes"],
])("refuses a Benchmark with `%s`", async (settings, field) => {
  const made = await benchmarkWorkspace({ benchmark: `${BENCHMARK}${settings}\n` });
  closing.push(async () => {
    await made.engine.close();
    made.ws.cleanup();
  });

  await expect(made.engine.checkGraders("writer")).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining(field),
  });
});

it("says that there is no sandbox on a platform it has none for", async () => {
  expect(await systemSandbox("win32").unavailable()).toContain("macOS and Linux");
});

it.skipIf(process.platform === "linux")("names bubblewrap where Linux lacks it", async () => {
  expect(await systemSandbox("linux").unavailable()).toContain("apt install bubblewrap");
});

// What an MCP server's configuration adds to its environment is the Trial's, so it must not steer the sandbox itself.
describe.skipIf(process.platform === "win32")("launching what a Trial's configuration names", () => {
  async function wrapped(platform: "darwin" | "linux", command: string, env: Record<string, string>) {
    const workspaceDir = mkdtempSync("/tmp/telemachus-test-");
    closing.push(() => rmSync(workspaceDir, { recursive: true, force: true }));
    const repository = join(workspaceDir, "trial", "repository");
    mkdirSync(repository, { recursive: true });
    const sandbox = systemSandbox(platform);
    const confinement = await sandbox.confine({ workspaceDir, repository, hosts: [], variables: [] });
    closing.push(confinement.close);
    return confinement.wrap(command, ["x"], { cwd: repository, env });
  }

  it("never takes the command for an option of sandbox-exec", async () => {
    const { args } = await wrapped("darwin", "-D", {});

    expect(args.slice(-3)).toEqual(["--", "-D", "x"]);
  });

  it("gives the dynamic loader's variables to the confined process, never to bwrap itself", async () => {
    const hostile = { LD_PRELOAD: "./evil.so", LD_LIBRARY_PATH: ".", GLIBC_TUNABLES: "a=1", GCONV_PATH: "." };

    const { args, env } = await wrapped("linux", "node", { ...hostile, TOKEN: "s3cret" });

    for (const [name, value] of Object.entries(hostile)) {
      expect(env).not.toHaveProperty(name);
      expect(args.join(" ")).toContain(`--setenv ${name} ${value}`);
      expect(args.indexOf(name)).toBeLessThan(args.indexOf("--"));
    }
    // What may be a secret stays out of the arguments, which every user of the machine can see.
    expect(env.TOKEN).toBe("s3cret");
    expect(args.join(" ")).not.toContain("s3cret");
  });
});

const plan = {
  workspace: "/home/me/project",
  repository: "/home/me/project/.telemachus/trials/1/repository",
  home: "/home/me/project/.telemachus/trials/1/home",
  tmp: "/tmp/telemachus-x/tmp",
  socket: "/tmp/telemachus-x/proxy/socket",
  nodeFolders: ["/home/me/.nvm/versions/node/v24/bin"],
};

/** The paths `bwrap` mounts with this option, in order. */
const mounted = (args: string[], option: string) => args.flatMap((a, i) => (a === option ? [args[i + 1]!] : []));

describe("what bwrap is asked for", () => {
  it("cuts the network and mounts only the system and the Trial's own folders", () => {
    const args = bubblewrapArgs(plan, plan.repository, "/bin/sh", ["-c", "true"]);

    expect(args).toContain("--unshare-all");
    expect(mounted(args, "--bind")).toEqual([plan.tmp, plan.home, plan.repository]);
    expect(mounted(args, "--ro-bind-try")).toContain("/usr");
    expect(mounted(args, "--ro-bind-try").filter((p) => p.startsWith("/home"))).toEqual(plan.nodeFolders);
    // The private /tmp goes in first: what is bound under it afterwards stays visible.
    expect(args.indexOf("--tmpfs")).toBeLessThan(args.indexOf("--bind"));
    expect(args.slice(args.indexOf("--") + 1)).toEqual(["/bin/sh", "-c", "true"]);
  });

  it("hides a Workspace that lies inside a system folder", () => {
    const inside = { ...plan, workspace: "/opt/project" };

    const args = bubblewrapArgs(inside, plan.repository, "/bin/sh", []);

    expect(mounted(args, "--tmpfs")).toEqual(["/opt/project", "/tmp"]);
  });

  it("names a moved repository by the path it had too, as a link", () => {
    const alias = plan.repository;
    const moved = { ...plan, repository: `${plan.repository}-moved`, alias };

    const args = bubblewrapArgs(moved, moved.repository, "/bin/sh", []);

    expect(mounted(args, "--bind")).toEqual([plan.tmp, plan.home, moved.repository]);
    const link = args.indexOf("--symlink");
    expect(args.slice(link, link + 3)).toEqual(["--symlink", moved.repository, alias]);
    expect(link).toBeGreaterThan(args.lastIndexOf("--bind"));
  });

  it("mounts what one process may read besides, to read only, and under the Trial's own folders", () => {
    const other = `${plan.workspace}/.telemachus/worktrees/run-1-path-1`;

    const args = bubblewrapArgs({ ...plan, reads: [other, "/tmp/telemachus-y/home"] }, plan.repository, "git", []);

    expect(mounted(args, "--ro-bind")).toEqual([other, "/tmp/telemachus-y/home"]);
    expect(args.lastIndexOf("--ro-bind")).toBeLessThan(args.indexOf("--bind"));
    // The private /tmp goes in first, or it would hide the second.
    expect(args.indexOf("--tmpfs")).toBeLessThan(args.indexOf("--ro-bind"));
  });

  it("runs the command behind the forwarder when there is a proxy", () => {
    const args = bubblewrapArgs({ ...plan, proxy: { port: 0, close: async () => {} } }, plan.repository, "npm", ["ci"]);

    expect(mounted(args, "--ro-bind")).toEqual(["/tmp/telemachus-x/proxy"]);
    const run = args.slice(args.indexOf("--") + 1);
    expect(run).toEqual([process.execPath, "-e", FORWARDER, "--", plan.socket, "3128", "npm", "ci"]);
  });
});

describe.skipIf(process.platform === "win32")("the forwarder inside the Linux sandbox", () => {
  const run = (args: string[]) =>
    new Promise<{ code: number | null; out: string }>((done) => {
      const child = spawn(process.execPath, ["-e", FORWARDER, "--", ...args]);
      let out = "";
      child.stdout.on("data", (b) => (out += b));
      child.on("close", (code) => done({ code, out }));
    });

  it("passes a local port on to the proxy's unix socket, and ends as its command does", async () => {
    const folder = mkdtempSync("/tmp/telemachus-test-");
    closing.push(() => rmSync(folder, { recursive: true, force: true }));
    const socket = join(folder, "socket");
    const listed = await serve();
    closing.push((await startProxy([`127.0.0.1:${listed}`], { path: socket })).close);
    const free = await serve();
    await closing.pop()!();

    const { code, out } = await run([
      socket,
      String(free),
      "curl",
      "-sS",
      "-x",
      `http://127.0.0.1:${free}`,
      "-w",
      " %{http_code}",
      `http://127.0.0.1:${listed}/`,
    ]);

    expect(out).toBe(`host 127.0.0.1:${listed} 200`);
    expect(code).toBe(0);
    expect((await run([socket, String(free), "/bin/sh", "-c", "exit 7"])).code).toBe(7);
  });
});
