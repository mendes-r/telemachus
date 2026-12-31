/**
 * Trial Confinement (ADR 0017): the operating system's own sandbox, as a wrapper around the launch of a process. It
 * holds the process, and everything it starts, to the Trial repository (or the clone of the Parallel Path it is in), the
 * system's executables and libraries (read only), the hosts the Benchmark lists (through the proxy of
 * confinement-proxy.ts) and an environment of `PATH`, `HOME` inside the Trial, `LANG` and the variables the Benchmark
 * lists.
 *
 * On macOS that is `sandbox-exec` with a profile written here, and on Linux `bubblewrap`.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import type { ListenOptions } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { listedOnlyFetch, startProxy, type FilteringProxy } from "./confinement-proxy.js";

/** A process as it is to be started: what `spawn`, or an MCP server's stdio transport, is given. */
export interface Launch {
  command: string;
  args: string[];
  /** The whole environment of the process. */
  env: Record<string, string>;
}

export interface Confinement {
  /**
   * The launch of `command` inside the sandbox. `env` is added to the allowed environment, over it. `reads` are other
   * folders this one process may read, by their real paths: only for what Telemachus itself does for a Trial, such as
   * bringing its Parallel Paths together, and never for a Step's.
   */
  wrap(
    command: string,
    args: string[],
    options: { cwd: string; env?: Record<string, string>; reads?: readonly string[] },
  ): Launch;
  /**
   * The Trial repository and the `HOME` and temporary folder of its own, by the real paths they had before anything of
   * the Trial ran. Absent when nothing is held back.
   */
  folders?: { repository: string; home: string; tmp: string };
  /** What of `env` Telemachus may fill into what it launches: what the sandbox itself would show of it. */
  allowed(env: Record<string, string | undefined>): Record<string, string | undefined>;
  /** For what Telemachus itself asks over the network on the Trial's behalf: only of a listed host. */
  fetch(url: string | URL, init?: RequestInit): Promise<Response>;
  /** Ends what the confinement itself keeps going. What it launched must have ended. */
  close(): Promise<void>;
}

/** What one Trial is held to. */
export interface ConfinedTrial {
  /** The Workspace, of which nothing but the Trial repository can be read. */
  workspaceDir: string;
  /** The Trial repository, which is read and written. */
  repository: string;
  /** A path the repository was moved from, left as a link to it, by which it can still be named. */
  alias?: string;
  /** The hosts that can be reached, each a name, held to one port by `name:port`. */
  hosts: string[];
  /** The environment variables passed on, besides `PATH`, `HOME` and `LANG`. */
  variables: string[];
}

export interface Sandbox {
  /** Why Trials can't be confined on this machine, if they can't. It is found out by running the sandbox. */
  unavailable(): Promise<string | undefined>;
  confine(trial: ConfinedTrial): Promise<Confinement>;
}

/** The folders of the Telemachus process's own Node, which may be installed outside the system's: nvm, Volta. */
async function nodeFolders(): Promise<string[]> {
  const node = await realpath(process.execPath);
  const prefix = dirname(dirname(node));
  return [node, ...["bin", "lib", "include"].map((folder) => join(prefix, folder))];
}

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** Every folder above the paths, up to and including the root. */
function ancestors(paths: string[]): string[] {
  const found = new Set<string>();
  for (let path of paths) while (path !== dirname(path)) found.add((path = dirname(path)));
  return [...found];
}

/** What the rules of one platform are made of, all as real paths. */
interface Plan {
  workspace: string;
  repository: string;
  alias?: string;
  home: string;
  tmp: string;
  /** Where the proxy's unix socket is, on Linux. */
  socket: string;
  nodeFolders: string[];
  proxy?: FilteringProxy;
  /** Folders to read besides, for one process. */
  reads?: readonly string[];
}

// macOS

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * The system's executables and libraries. Not all of /Library, /private/var or /opt, which hold other programs' data.
 */
const MAC_SYSTEM = [
  "/bin",
  "/sbin",
  "/usr",
  "/System",
  "/Library/Apple",
  "/Library/Developer",
  "/Library/Frameworks",
  "/Library/Java",
  "/Library/Python",
  "/Library/Ruby",
  "/Library/Preferences/com.apple.dt.Xcode.plist",
  "/Applications/Xcode.app",
  "/opt/homebrew",
  "/opt/local",
  "/private/etc",
  "/private/var/db/dyld",
  "/private/var/db/timezone",
  "/private/var/db/xcode_select_link",
  "/private/var/select",
];
/** Inside those, where services keep their data. */
const MAC_SYSTEM_DATA = ["/opt/homebrew/var", "/usr/local/var"];
/** Not all of /dev, which holds the terminals of everything else this user runs. */
const MAC_DEVICES = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/tty", "/dev/dtracehelper"];
const MAC_SYMLINKS = ["/tmp", "/var", "/etc"];

/**
 * What a program asks the kernel about the machine. Named one by one: an unfiltered `sysctl-read` would give back,
 * through `KERN_PROCARGS2`, the environment of any process of this user, `deny process-info*` notwithstanding.
 */
const MAC_SYSCTL_PREFIXES = ["hw.", "vm.", "machdep.", "sysctl."];
const MAC_SYSCTLS = [
  "kern.argmax",
  "kern.boottime",
  "kern.hostname",
  "kern.maxfilesperproc",
  "kern.maxproc",
  "kern.ngroups",
  "kern.osproductversion",
  "kern.osrelease",
  "kern.ostype",
  "kern.osvariant_status",
  "kern.osversion",
  "kern.usrstack64",
  "kern.version",
];
const MAC_SYSCTL_RULE = `(allow sysctl-read ${[
  ...MAC_SYSCTL_PREFIXES.map((name) => `(sysctl-name-prefix "${name}")`),
  ...MAC_SYSCTLS.map((name) => `(sysctl-name "${name}")`),
].join(" ")})`;

const quoted = (path: string) => JSON.stringify(path);
const literals = (paths: string[]) => paths.map((p) => `(literal ${quoted(p)})`).join(" ");
const subpaths = (paths: string[]) => paths.map((p) => `(subpath ${quoted(p)})`).join(" ");

/** The sandbox profile of a Trial. A later rule takes precedence over an earlier one. */
function macProfile({ workspace, repository, alias, home, tmp, nodeFolders, proxy, reads = [] }: Plan): string {
  const own = [repository, home, tmp];
  // Node looks for a package.json above the file it runs, and fails on one it may not read: this one stops it.
  const marker = join(dirname(repository), "package.json");
  const readable = [...MAC_SYSTEM, ...nodeFolders.filter((f) => !under(workspace, f))];
  const sockets = `(remote unix-socket (subpath ${quoted(tmp)}))`;
  const bound = `(local unix-socket (subpath ${quoted(tmp)}))`;
  const services = [
    "com.apple.system.opendirectoryd.libinfo",
    // Certificates are checked by these, which only a Trial with a host to reach needs.
    ...(proxy ? ["com.apple.trustd", "com.apple.trustd.agent"] : []),
  ];
  return [
    "(version 1)",
    "(deny default)",
    "(allow process-exec*)",
    "(allow process-fork)",
    "(allow signal (target same-sandbox))",
    // Denied by name: `deny default` leaves it open, and through it a process reads another's environment.
    "(deny process-info*)",
    "(allow process-info* (target same-sandbox))",
    MAC_SYSCTL_RULE,
    "(allow ipc-posix-sem)",
    `(allow mach-lookup ${services.map((s) => `(global-name ${quoted(s)})`).join(" ")})`,
    `(allow file-read-metadata ${literals([...ancestors([...readable, ...own, ...reads]), ...MAC_SYMLINKS])})`,
    `(allow file-read* (literal "/") ${subpaths(readable)} ${literals(MAC_DEVICES)} (subpath "/dev/fd"))`,
    `(deny file-read* ${subpaths([...MAC_SYSTEM_DATA, "/Library/Keychains", workspace])})`,
    `(allow file-read-metadata ${literals(ancestors([...own, ...reads]).filter((a) => under(a, workspace)))})`,
    // The link alone: where it leads is allowed or not by its own path.
    `(allow file-read* ${literals([marker, ...(alias ? [alias] : [])])})`,
    ...(reads.length > 0 ? [`(allow file-read* ${subpaths([...reads])})`] : []),
    `(allow file-read* file-write* ${subpaths(own)})`,
    // The repository itself stays where and what it is: not to be replaced by a link to somewhere else.
    `(deny file-write-unlink file-write-create ${literals([repository])})`,
    `(allow file-write-data file-ioctl ${literals(MAC_DEVICES)} (subpath "/dev/fd"))`,
    // Test runners and build tools talk to themselves over unix sockets.
    "(allow system-socket)",
    `(allow network-bind ${bound})`,
    `(allow network-inbound ${bound})`,
    `(allow network-outbound ${sockets})`,
    ...(proxy ? [`(allow network-outbound (remote ip "localhost:${proxy.port}"))`] : []),
  ].join("\n");
}

// Linux

const LINUX_SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/opt", "/nix/store"];

/** The port of the proxy inside the sandbox, whose network is its own. */
const INSIDE_PORT = 3128;

/**
 * Run by Node inside the sandbox, whose network is cut: it listens where `HTTP_PROXY` points, passes each connection on
 * to the proxy's unix socket, and runs the command. Arguments: the socket, the port, the command and its arguments.
 */
export const FORWARDER = `
const [socket, port, command, ...args] = process.argv.slice(1);
const net = require("node:net");
const server = net.createServer((client) => {
  const proxy = net.connect(socket);
  client.on("error", () => proxy.destroy());
  proxy.on("error", () => client.destroy());
  client.pipe(proxy);
  proxy.pipe(client);
});
server.listen(Number(port), "127.0.0.1", () => {
  const child = require("node:child_process").spawn(command, args, { stdio: "inherit" });
  child.on("error", (e) => {
    console.error(e.message);
    process.exit(127);
  });
  child.on("exit", (code, signal) => process.exit(code ?? 128 + require("node:os").constants.signals[signal]));
});
`;

/** The arguments of `bwrap` that confine a process started in `cwd`. Later mounts go over earlier ones. */
export function bubblewrapArgs(plan: Plan, cwd: string, command: string, args: string[]): string[] {
  const { workspace, repository, alias, home, tmp, socket, nodeFolders, proxy, reads = [] } = plan;
  const system = [...LINUX_SYSTEM, ...nodeFolders.filter((f) => !under(workspace, f))];
  const bind = (kind: string, path: string) => [kind, path, path];
  return [
    "--die-with-parent",
    "--new-session",
    // Its own network, processes and IPC: nothing outside can be reached or seen.
    "--unshare-all",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    ...system.flatMap((path) => bind("--ro-bind-try", path)),
    // A Workspace inside a system folder is hidden again.
    ...(system.some((folder) => under(workspace, folder)) ? ["--tmpfs", workspace] : []),
    "--tmpfs",
    "/tmp",
    ...reads.flatMap((path) => bind("--ro-bind", path)),
    ...[tmp, home, repository].flatMap((path) => bind("--bind", path)),
    ...(alias ? ["--symlink", repository, alias] : []),
    ...(proxy ? bind("--ro-bind", dirname(socket)) : []),
    "--chdir",
    cwd,
    "--",
    ...(proxy ? [process.execPath, "-e", FORWARDER, "--", socket, String(INSIDE_PORT), command] : [command]),
    ...args,
  ];
}

/**
 * What steers the loader and C library of `bwrap`, which itself runs outside the sandbox: a variable of these names goes
 * to the confined process only, or a Trial's configuration could have its own code loaded into `bwrap`. (macOS ignores
 * the loader's variables for `sandbox-exec`, a system binary.)
 */
const STEERS_BWRAP = /^(LD_|GLIBC_|MALLOC_|GCONV_PATH$|LOCPATH$|NLSPATH$)/;

/** The launch in `bwrap`. A variable that may be a secret stays in the environment, not among the visible arguments. */
function bubblewrapLaunch(bwrap: string, args: string[], env: Record<string, string>): Launch {
  const inside = Object.entries(env).filter(([name]) => STEERS_BWRAP.test(name));
  return {
    command: bwrap,
    args: [...inside.flatMap(([name, value]) => ["--setenv", name, value]), ...args],
    env: Object.fromEntries(Object.entries(env).filter(([name]) => !STEERS_BWRAP.test(name))),
  };
}

// Both

type SandboxedPlatform = "darwin" | "linux";

/** What differs from one platform's sandbox to the other's. */
interface PlatformSandbox {
  /** What has to be installed and isn't. */
  missing(): string | undefined;
  /** What to say when the sandbox is there and doesn't work. */
  broken(failure: string): string;
  /** Where the proxy listens, with the unix socket's path if it takes one. */
  listen(socket: string): Promise<ListenOptions>;
  /** The port a confined process finds the proxy on. */
  proxyPort(proxy: FilteringProxy): number;
  /** Makes the launcher of one confinement: how a process is started in its sandbox. */
  launcher(plan: Plan): (launch: Launch, cwd: string) => Launch;
}

const PLATFORMS: Record<SandboxedPlatform, PlatformSandbox> = {
  darwin: {
    missing: () => undefined,
    broken: (failure) => `${SANDBOX_EXEC} can't sandbox here: ${failure}`,
    listen: async () => ({ host: "127.0.0.1", port: 0 }),
    proxyPort: (proxy) => proxy.port,
    launcher: (plan) => {
      const profile = macProfile(plan);
      // After `--`, a command is not taken for an option of `sandbox-exec`, however it is spelled.
      return ({ command, args, env }) => ({
        command: SANDBOX_EXEC,
        args: ["-p", profile, "--", command, ...args],
        env,
      });
    },
  },
  linux: {
    missing: () =>
      onPath("bwrap")
        ? undefined
        : "Linux needs bubblewrap, which is not installed. Install it, for example with `apt install bubblewrap`.",
    broken: (failure) =>
      `bubblewrap is installed but can't sandbox here: ${failure}. Ubuntu 23.10 and later need \`sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0\`.`,
    listen: async (socket) => {
      await mkdir(dirname(socket));
      return { path: socket };
    },
    proxyPort: () => INSIDE_PORT,
    launcher: (plan) => {
      const bwrap = onPath("bwrap") ?? "bwrap";
      return ({ command, args, env }, cwd) => bubblewrapLaunch(bwrap, bubblewrapArgs(plan, cwd, command, args), env);
    },
  },
};

const platformSandbox = (platform: NodeJS.Platform): PlatformSandbox | undefined =>
  platform === "darwin" || platform === "linux" ? PLATFORMS[platform] : undefined;

/** The allowed environment: nothing of Telemachus's own but what is named. */
function environment(plan: Plan, variables: string[], port: number | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "LANG", ...variables]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  env.HOME = plan.home;
  env.TMPDIR = plan.tmp;
  if (port !== undefined) {
    const url = `http://127.0.0.1:${port}`;
    for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) env[name] = url;
    // Node's own requests go through a proxy only when told to.
    env.NODE_USE_ENV_PROXY = "1";
  }
  return env;
}

/** Gives back the folders a Trial made read-only, in which nothing could be replaced or removed. No link is followed. */
export async function makeWritable(folder: string): Promise<void> {
  await chmod(folder, (await lstat(folder)).mode | 0o700);
  for (const entry of await readdir(folder, { withFileTypes: true }))
    if (entry.isDirectory()) await makeWritable(join(folder, entry.name));
}

/** The first file of this name on the `PATH`, so that a Trial's `PATH` can't name another. */
const onPath = (name: string) =>
  (process.env.PATH ?? "")
    .split(delimiter)
    .filter((folder) => folder.startsWith("/"))
    .map((folder) => join(folder, name))
    .find((path) => existsSync(path));

async function confine(platform: PlatformSandbox, trial: ConfinedTrial): Promise<Confinement> {
  const workspace = await realpath(trial.workspaceDir);
  const repository = await realpath(trial.repository);
  // Node looks for one above the repository, and fails on one it may not read.
  await writeFile(join(dirname(repository), "package.json"), "{}\n");
  // Short, so that a unix socket's path fits in it: under the Workspace it would not.
  const scratch = await realpath(await mkdtemp("/tmp/telemachus-"));
  const tmp = join(scratch, "tmp");
  await mkdir(tmp);
  // Made anew for each confinement, so that a Grader finds nothing its Trial left in its HOME. Beside the scratch
  // folder and not in the Trial's, so that no path a Step can see names Benchmarks or Trials.
  const home = join(scratch, "home");
  await mkdir(home);
  const socket = join(scratch, "proxy", "socket");
  const alias = trial.alias && join(await realpath(dirname(trial.alias)), basename(trial.alias));
  const plan: Plan = {
    workspace,
    repository,
    home,
    tmp,
    socket,
    nodeFolders: await nodeFolders(),
    ...(alias ? { alias } : {}),
  };
  try {
    if (trial.hosts.length > 0) plan.proxy = await startProxy(trial.hosts, await platform.listen(socket));
  } catch (e) {
    await rm(scratch, { recursive: true, force: true });
    throw e;
  }
  const port = plan.proxy && platform.proxyPort(plan.proxy);
  const launch = platform.launcher(plan);
  const launchReading = (reads: readonly string[] | undefined) =>
    reads?.length ? platform.launcher({ ...plan, reads }) : launch;
  return {
    allowed: (env) => ({
      ...Object.fromEntries(["PATH", "LANG", ...trial.variables].map((name) => [name, env[name]])),
      HOME: home,
    }),
    fetch: listedOnlyFetch(trial.hosts),
    folders: { repository, home, tmp },
    wrap: (command, args, { cwd, env = {}, reads }) => {
      const whole = { ...environment(plan, trial.variables, port), ...env };
      return launchReading(reads)({ command, args, env: whole }, cwd);
    },
    close: async () => {
      await plan.proxy?.close();
      // Moved first: what was left running could go on writing into it, so that it is never empty.
      const doomed = `${scratch}-removing`;
      await rename(scratch, doomed);
      // A Trial or a Grader can leave folders read-only in its HOME: Go's module cache is so.
      await makeWritable(doomed).catch(() => {});
      await rm(doomed, { recursive: true, force: true });
    },
  };
}

/** Runs a launch and says what went wrong, if anything did. */
function failureOf({ command, args, env }: Launch, cwd: string): Promise<string | undefined> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "ignore", "pipe"], timeout: 30_000 });
    let said = "";
    child.stderr!.on("data", (b: Buffer) => (said = (said + b.toString("utf8")).slice(-500)));
    child.on("error", (e) => done(e.message));
    child.on("close", (code, signal) =>
      done(code === 0 ? undefined : said.trim() || `it ended with ${signal ?? code}`),
    );
  });
}

/** Confines an empty Trial and runs `true` in it: finding the program is not enough to know that it works. */
async function probe(platform: PlatformSandbox): Promise<string | undefined> {
  const workspaceDir = await mkdtemp(join(tmpdir(), "telemachus-probe-"));
  try {
    const repository = join(workspaceDir, "trial", "repository");
    await mkdir(repository, { recursive: true });
    const confinement = await confine(platform, { workspaceDir, repository, hosts: [], variables: [] });
    try {
      return await failureOf(confinement.wrap("/bin/sh", ["-c", "true"], { cwd: repository }), repository);
    } finally {
      await confinement.close();
    }
  } finally {
    await rm(workspaceDir, { recursive: true, force: true });
  }
}

/** The sandbox of this operating system. */
export function systemSandbox(name: NodeJS.Platform = process.platform): Sandbox {
  const platform = platformSandbox(name);
  return {
    async unavailable() {
      if (!platform)
        return "Trial Confinement uses the operating system's sandbox, which Telemachus has for macOS and Linux only.";
      const missing = platform.missing();
      if (missing !== undefined) return missing;
      const failure = await probe(platform).catch((e: Error) => e.message);
      return failure === undefined ? undefined : platform.broken(failure);
    },
    confine(trial) {
      if (!platform) throw new Error(`No Trial Confinement on ${name}`);
      return confine(platform, trial);
    },
  };
}
