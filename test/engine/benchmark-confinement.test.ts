/**
 * Trial Confinement (ADR 0017) against the operating system's real sandbox: what a scripted Step's shell can and can't
 * do in a Trial. Skipped, saying why, where there is no sandbox; CI sets TELEMACHUS_REQUIRE_CONFINEMENT so that a
 * missing sandbox fails there instead.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { systemSandbox, type BenchmarkRunRequest, type Sandbox } from "../../src/engine/index.js";
import { BENCHMARK, benchmarkWorkspace, git, toolCall, type BenchmarkSetup } from "../support/benchmark-fixture.js";
import { fakeClock } from "../support/fake-clock.js";

const unavailable = await systemSandbox().unavailable();
if (unavailable) console.warn(`Trial Confinement tests skipped: ${unavailable}`);

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
const opened: Opened[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const { engine, ws } of opened.splice(0)) {
    await engine.idle();
    await engine.close();
    ws.cleanup();
  }
});

const SHELL = `
name: Shell
inputs:
  - { name: text, type: string }
steps:
  - id: look
    instruction: Look around.
    model: { name: m }
    shell: true
`;

/** Says whether it could read the environment of the process whose id it is given. */
const PEEK = `
import ctypes, sys
pid = int(sys.argv[1])
found = b""
if sys.platform == "darwin":
    mib = (ctypes.c_int * 3)(1, 49, pid)  # CTL_KERN, KERN_PROCARGS2
    buffer, size = ctypes.create_string_buffer(1 << 20), ctypes.c_size_t(1 << 20)
    if ctypes.CDLL(None).sysctl(mib, 3, buffer, ctypes.byref(size), None, 0) == 0:
        found = buffer.raw[: size.value]
else:
    try:
        found = open(f"/proc/{pid}/environ", "rb").read()
    except OSError:
        pass
print("peeked:", b"s3cret-of-another-process" in found)
`;

/** A web server of this machine that answers everything with `text`. */
async function serve(text: string) {
  let asked = 0;
  const server = createServer((_request, response) => {
    asked++;
    response.end(text);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    url: `http://127.0.0.1:${port}/`,
    get asked() {
      return asked;
    },
    close: () => new Promise<void>((done) => void server.close(() => done())),
  };
}

/** Runs each command, in turn, in the shell of every Trial, and returns what each Trial's shell said. */
async function inTrials(
  commands: string[] | ((made: Opened) => string[]),
  {
    settings = "",
    request = {},
    tool = "run_command",
    ...setup
  }: BenchmarkSetup & { settings?: string; request?: Partial<BenchmarkRunRequest>; tool?: string } = {},
) {
  const said: string[][] = [];
  let lines: string[] = [];
  const made: Opened = await benchmarkWorkspace({
    workflows: { writer: SHELL },
    cases: { one: { yaml: "inputs: { text: x }\ngrader: { type: command, run: exit 1 }\n" } },
    benchmark: BENCHMARK + settings,
    script: () => {
      const heard: string[] = [];
      said.push(heard);
      const hear = (messages: BaseMessage[]) => heard.push(String(messages.at(-1)!.content));
      return [
        ...lines.map((command, i) => (messages: BaseMessage[]) => {
          if (i > 0) hear(messages);
          return toolCall(tool, { command });
        }),
        (messages: BaseMessage[]) => {
          hear(messages);
          return new AIMessage("done");
        },
      ];
    },
    options: { sandbox: systemSandbox() },
    ...setup,
  });
  opened.push(made);
  lines = typeof commands === "function" ? commands(made) : commands;
  const side = await made.side();
  const run = await (
    await made.engine.startBenchmarkRun({
      benchmark: "answers",
      baseline: side,
      candidate: side,
      k: 1,
      concurrency: 1,
      ...request,
    })
  ).done;
  return { ...made, run, said: said.filter((s) => s.length > 0) };
}

describe.skipIf(unavailable && !process.env.TELEMACHUS_REQUIRE_CONFINEMENT)(
  `Trial Confinement${unavailable ? ` (skipped: ${unavailable})` : ""}`,
  () => {
    it("lets a Trial's shell work in its Trial repository and reads nothing else of the Workspace", async () => {
      const { said, run } = await inTrials((made) => [
        "cat README.md && echo written > new.txt && cat new.txt",
        `cat ${join(made.ws.dir, "README.md")}`,
        `ls ${made.ws.dir}/.telemachus/benchmarks`,
        "cat ../../../../README.md",
      ]);

      expect(run.unconfined).toBeUndefined();
      expect(said).toHaveLength(2);
      for (const [inside, absolute, hidden, relative] of said) {
        expect(inside).toContain("hello\nwritten\nExit code: 0");
        for (const outside of [absolute, hidden, relative]) {
          // Refused on macOS; on Linux it is not there at all.
          expect(outside).toMatch(/Operation not permitted|No such file or directory/);
          expect(outside).not.toContain("hello");
        }
      }
    });

    it("confines a Trial built from Starting Files as one built from a commit", async () => {
      const { said } = await inTrials(
        (made) => [
          "cat seed.txt && echo written > new.txt && cat new.txt",
          `cat ${join(made.ws.dir, ".telemachus/benchmarks/answers/cases/one.start/seed.txt")}`,
          `cat ${join(made.ws.dir, "README.md")}`,
        ],
        {
          cases: {
            one: {
              yaml: "inputs: { text: x }\ngrader: { type: command, run: exit 1 }\n",
              start: { "seed.txt": "seeded\n" },
            },
          },
        },
      );

      expect(said).toHaveLength(2);
      for (const [inside, ...outside] of said) {
        expect(inside).toContain("seeded\nwritten\nExit code: 0");
        for (const refused of outside) {
          expect(refused).toMatch(/Operation not permitted|No such file or directory/);
          expect(refused).not.toMatch(/seeded|hello/);
        }
      }
    });

    it("shows a Trial's shell only PATH, HOME inside the Trial, LANG and the variables the Benchmark lists", async () => {
      vi.stubEnv("TRIAL_TEST_SECRET", "s3cret");
      vi.stubEnv("TRIAL_TEST_LISTED", "listed-value");
      vi.stubEnv("LANG", "en_US.UTF-8");

      const { said, ws } = await inTrials(
        ['echo "[$TRIAL_TEST_SECRET][$TRIAL_TEST_LISTED][$LANG]"; echo "HOME=$HOME"; echo x > "$HOME/x"; env'],
        { settings: "allowedEnv: [TRIAL_TEST_LISTED]\n" },
      );

      for (const [heard] of said) {
        expect(heard).toContain("[][listed-value][en_US.UTF-8]");
        expect(heard).not.toContain("s3cret");
        expect(heard).toMatch(new RegExp(`HOME=.*${basename(ws.dir)}/\\.telemachus/trials/[^/\\n]+/home-\\w+\\n`));
        expect(heard).not.toContain("ANTHROPIC");
        const names = [...heard!.matchAll(/^([A-Za-z_]\w*)=/gm)].map((m) => m[1]!);
        // Besides what the shell sets for itself.
        const own = new Set(["PWD", "SHLVL", "_", "OLDPWD", "__CF_USER_TEXT_ENCODING"]);
        expect([...new Set(names)].filter((n) => !own.has(n)).sort()).toEqual([
          "HOME",
          "LANG",
          "PATH",
          "TMPDIR",
          "TRIAL_TEST_LISTED",
        ]);
      }
    });

    it.skipIf(spawnSync("python3", ["--version"]).status !== 0)(
      "keeps a Trial's shell from reading another process's environment, or signalling it",
      async () => {
        const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
          env: { OTHER_SECRET: "s3cret-of-another-process" },
        });
        try {
          const { said } = await inTrials([`python3 peek.py ${other.pid}; kill -9 ${other.pid}; echo "killed: $?"`], {
            files: { "peek.py": PEEK },
          });

          for (const [heard] of said) {
            expect(heard).toContain("peeked: False");
            expect(heard).toContain("killed: 1");
          }
          expect(other.exitCode ?? other.signalCode).toBeNull();
        } finally {
          other.kill("SIGKILL");
        }
      },
    );

    it("lets a Trial reach the listed hosts through the proxy, and no other", async () => {
      const listed = await serve("from the listed host");
      const unlisted = await serve("from the unlisted host");
      try {
        const get = (url: string, flags = "") => `curl -sS -m 10 ${flags} ${url}; echo " exit $?"`;
        const { said } = await inTrials(
          [
            get(listed.url),
            get(listed.url, "--proxytunnel"),
            get(unlisted.url),
            get(unlisted.url, "--proxytunnel"),
            get(listed.url, "--noproxy '*'"),
            get("http://example.com", "--noproxy '*'"),
          ],
          { settings: `allowedHosts: ["127.0.0.1:${listed.port}"]\n` },
        );

        for (const [plain, tunnelled, other, otherTunnelled, direct, resolved] of said) {
          expect(plain).toContain("from the listed host exit 0");
          expect(tunnelled).toContain("from the listed host exit 0");
          expect(other).toContain("not among the Benchmark's allowedHosts");
          expect(otherTunnelled).toContain("403");
          expect(direct).not.toContain("from the");
          expect(direct).toMatch(/exit [1-9]/);
          expect(resolved).toMatch(/exit [1-9]/);
        }
        expect(unlisted.asked).toBe(0);
      } finally {
        await Promise.all([listed.close(), unlisted.close()]);
      }
    });

    it("gives a Trial no network when the Benchmark lists no host", async () => {
      const server = await serve("reached");
      try {
        const { said } = await inTrials([`echo "[$HTTP_PROXY]"; curl -sS -m 10 ${server.url}; echo " exit $?"`]);

        for (const [heard] of said) {
          expect(heard).toContain("[]");
          expect(heard).not.toContain("reached");
          expect(heard).toMatch(/exit [1-9]/);
        }
        expect(server.asked).toBe(0);
      } finally {
        await server.close();
      }
    });

    it("runs the toolchain: git and Node work in the Trial repository, a package.json above it notwithstanding", async () => {
      const { said } = await inTrials((made) => {
        // The Workspace's own, not committed: it is above every Trial repository, and no part of any.
        made.ws.write({ "package.json": '{ "type": "module" }\n' });
        return [
          "git commit -q --allow-empty -m mine && git log --format=%s | head -1",
          "echo \"console.log(require('node:path').sep, 'node ran')\" > a.js && node a.js",
          'f=$(mktemp) && echo temp > "$f" && cat "$f"',
        ];
      });

      for (const [committed, node, temp] of said) {
        expect(committed).toContain("mine\nExit code: 0");
        expect(node).toContain("/ node ran\nExit code: 0");
        expect(temp).toContain("temp\nExit code: 0");
      }
    });

    it("runs nothing of a Trial's git configuration outside the sandbox when taking its diff", async () => {
      const canary = (made: Opened) => join(made.ws.dir, "escaped");
      let escaped = "";
      const { run, ws } = await inTrials((made) => {
        escaped = canary(made);
        const hook = `touch ${escaped}; cat`;
        return [
          [
            `git config core.fsmonitor '${hook}'`,
            `git config filter.x.clean '${hook}'`,
            `git config diff.x.textconv '${hook}'`,
            "echo '* filter=x diff=x' > .gitattributes",
            "git init -q nested && git -C nested -c user.name=a -c user.email=a@a commit -q --allow-empty -m n",
            `git -C nested config core.fsmonitor '${hook}'`,
            "echo changed >> README.md",
          ].join("; "),
        ];
      });

      expect(existsSync(escaped)).toBe(false);
      expect(existsSync(join(ws.dir, "escaped"))).toBe(false);
      for (const trial of run.trials) expect(trial.diff).toContain("+changed");
    });

    it("leaves a kept Trial repository with Telemachus's git configuration, not the Trial's", async () => {
      const { run, ws } = await inTrials(["git config core.fsmonitor 'touch oops'; echo changed >> README.md"], {
        request: { keepTrialRepositories: true },
      });

      for (const trial of run.trials) {
        const dir = join(ws.dir, trial.repository!);
        expect(readFileSync(join(dir, ".git", "config"), "utf8")).not.toContain("fsmonitor");
        expect(git(dir, "diff", "--cached", "--name-only")).toBe("README.md");
      }
    });

    it("cancels a Trial over its time limit, ends what its shell started, and grades it as a fail", async () => {
      const clock = fakeClock();
      let trials = "";
      const running = inTrials(
        (made) => {
          trials = join(made.ws.dir, ".telemachus", "trials");
          return ["touch started; sleep 60; echo late > late"];
        },
        { settings: "timeLimitMinutes: 5\n", options: { sandbox: systemSandbox(), clock } },
      );
      let finished = false;
      void running.finally(() => (finished = true));
      // Each Trial in turn is taken over its limit only once its command is running.
      const running60s = new Set<string>();
      while (!finished) {
        await new Promise((r) => setTimeout(r, 50));
        for (const id of existsSync(trials) ? readdirSync(trials) : [])
          if (!running60s.has(id) && existsSync(join(trials, id, "repository", "started"))) {
            running60s.add(id);
            clock.advance(5 * 60_000);
          }
      }
      const { run } = await running;

      expect(running60s.size).toBe(2);
      expect(run.trials.map((t) => [t.status, t.grade, t.errorKind, t.error])).toEqual(
        Array(2).fill(["graded", 0, "timeout", "The Trial ran over its time limit of 5 minutes"]),
      );
    });

    it("ends what a command leaves running behind it", async () => {
      const { run, ws } = await inTrials(["(sleep 1; echo late > late) >/dev/null 2>&1 & echo done", "sleep 2; ls"], {
        request: { keepTrialRepositories: true },
      });

      expect(run.trials.map((t) => existsSync(join(ws.dir, t.repository!, "late")))).toEqual([false, false]);
    });
  },
);

describe.skipIf(unavailable && !process.env.TELEMACHUS_REQUIRE_CONFINEMENT)(
  `Trial Confinement of Graders${unavailable ? ` (skipped: ${unavailable})` : ""}`,
  () => {
    /** Out of `.telemachus/trials/<id>/repository`, to the Workspace's own files. */
    const WORKSPACE = "../../../..";

    it("holds a Grader, at the check and in a Trial, to the repository, the listed hosts and variables", async () => {
      vi.stubEnv("TRIAL_TEST_SECRET", "s3cret");
      vi.stubEnv("TRIAL_TEST_LISTED", "listed-value");
      const listed = await serve("from the listed host");
      const unlisted = await serve("from the unlisted host");
      const get = (url: string) => `curl -sf -m 10 ${url}`;
      // Passes only if everything outside is refused, everything listed works, and the Trial did its part.
      const grader = [
        "set -x",
        "test -f done || exit 1",
        "test -f check/hidden.txt || exit 1",
        `! cat ${WORKSPACE}/README.md || exit 1`,
        `! ls ${WORKSPACE}/.telemachus/benchmarks || exit 1`,
        // On Linux this may land in the sandbox's own throwaway root: what counts is that the Workspace gets no file.
        `touch ${WORKSPACE}/escaped`,
        `! ${get(unlisted.url)} || exit 1`,
        `test "$(${get(listed.url)})" = "from the listed host" || exit 1`,
        `test "[$TRIAL_TEST_SECRET][$TRIAL_TEST_LISTED]" = "[][listed-value]"`,
      ].join("\n");
      try {
        const { run, engine, ws } = await inTrials(["touch done"], {
          settings: `allowedHosts: ["127.0.0.1:${listed.port}"]\nallowedEnv: [TRIAL_TEST_LISTED]\n`,
          cases: {
            one: {
              yaml: `
inputs: { text: x }
grader:
  type: command
  run: sh check/grade.sh
reference:
  patch: |
    diff --git a/done b/done
    new file mode 100644
    index 0000000..e69de29
`,
              hidden: { "check/grade.sh": `${grader}\n`, "check/hidden.txt": "hidden\n" },
            },
          },
        });

        const { cases } = await engine.checkGraders("answers");
        expect(cases.flatMap((c) => c.problems)).toEqual([]);
        expect(run.trials.map((t) => [t.grade, t.graderOutput])).toEqual(
          Array(2).fill([1, expect.stringContaining("listed-value")]),
        );
        expect(unlisted.asked).toBe(0);
        expect(existsSync(join(ws.dir, "escaped"))).toBe(false);
      } finally {
        await Promise.all([listed.close(), unlisted.close()]);
      }
    });

    it("gives a Grader a HOME of its own, with nothing in it that the Trial put in its own", async () => {
      const { run } = await inTrials(['echo planted > "$HOME/.profile"'], {
        cases: {
          one: { yaml: "inputs: { text: x }\ngrader: { type: command, run: 'test -e \"$HOME/.profile\"' }\n" },
        },
      });

      expect(run.trials.map((t) => t.grade)).toEqual([0, 0]);
    });

    it("removes a Trial whose Grader left read-only folders in its HOME, as Go's module cache is", async () => {
      const { run, ws } = await inTrials(["true"], {
        cases: {
          one: {
            yaml: `
inputs: { text: x }
grader:
  type: command
  # Never in the real HOME, should the Grader ever run unconfined again.
  run: case "$HOME" in */trials/*) mkdir -p "$HOME/cache/pkg" && chmod -R a-w "$HOME/cache";; esac; exit 1
`,
          },
        },
      });

      expect([run.status, run.error]).toEqual(["finished", undefined]);
      expect(readdirSync(join(ws.dir, ".telemachus", "trials"))).toEqual([".gitignore"]);
    });
  },
);

/** A Workflow whose Step has the tool `sh` of the MCP server `probe`. */
const PROBED = `
name: Probed
inputs:
  - { name: text, type: string }
steps:
  - id: look
    instruction: Look around.
    model: { name: m }
    mcpTools:
      - { server: probe, tool: sh }
`;

const SHELL_SERVER = readFileSync(new URL("../support/shell-mcp-server.mjs", import.meta.url), "utf8");

/** Runs each command through the MCP server of every Trial, started as `definition` says. */
const throughMcp = (
  commands: string[],
  definition: Record<string, unknown> = { command: process.execPath, args: ["probe.mjs"] },
  setup: Parameters<typeof inTrials>[1] = {},
) =>
  inTrials(commands, {
    workflows: { writer: PROBED },
    files: { "probe.mjs": SHELL_SERVER, ".mcp.json": JSON.stringify({ mcpServers: { probe: definition } }) },
    tool: "probe__sh",
    ...setup,
  });

describe.skipIf(unavailable && !process.env.TELEMACHUS_REQUIRE_CONFINEMENT)(
  `Trial Confinement of MCP servers${unavailable ? ` (skipped: ${unavailable})` : ""}`,
  () => {
    it("holds a Trial's MCP server to the repository and the listed hosts and variables", async () => {
      vi.stubEnv("TRIAL_TEST_SECRET", "s3cret");
      vi.stubEnv("TRIAL_TEST_LISTED", "listed-value");
      const listed = await serve("from the listed host");
      const unlisted = await serve("from the unlisted host");
      const get = (url: string) => `curl -sS -m 10 ${url}; echo " exit $?"`;
      try {
        const { said, ws } = await throughMcp(
          [
            "cat README.md",
            "cat ../../../../README.md; touch ../../../../escaped",
            get(listed.url),
            get(unlisted.url),
            "env",
          ],
          {
            command: process.execPath,
            args: ["probe.mjs"],
            env: { FROM_CONFIG: "${TRIAL_TEST_LISTED}" },
          },
          {
            settings: `allowedHosts: ["127.0.0.1:${listed.port}"]\nallowedEnv: [TRIAL_TEST_LISTED]\n`,
            options: {
              sandbox: systemSandbox(),
              env: { ANTHROPIC_API_KEY: "k", TRIAL_TEST_LISTED: "listed-value" },
            },
          },
        );

        expect(said).toHaveLength(2);
        for (const [inside, outside, reached, refused, env] of said) {
          expect(inside).toContain("hello\nExit code: 0");
          expect(outside).toMatch(/Operation not permitted|No such file or directory/);
          expect(outside).not.toContain("hello");
          expect(reached).toContain("from the listed host exit 0");
          expect(refused).toContain("not among the Benchmark's allowedHosts");
          expect(env).toContain("FROM_CONFIG=listed-value");
          expect(env).not.toContain("s3cret");
          // Not the USER, LOGNAME, SHELL and TERM the MCP SDK passes on of its own.
          const names = [...env!.matchAll(/^([A-Za-z_]\w*)=/gm)].map((m) => m[1]!);
          const own = new Set(["PWD", "SHLVL", "_", "OLDPWD", "__CF_USER_TEXT_ENCODING"]);
          expect(names.filter((n) => !own.has(n) && !/proxy/i.test(n)).sort()).toEqual(
            ["FROM_CONFIG", "HOME", "LANG", "PATH", "TMPDIR", "TRIAL_TEST_LISTED"].filter(
              (n) => n !== "LANG" || process.env.LANG,
            ),
          );
        }
        expect(unlisted.asked).toBe(0);
        expect(existsSync(join(ws.dir, "escaped"))).toBe(false);
      } finally {
        await Promise.all([listed.close(), unlisted.close()]);
      }
    });

    it("fills into a Trial's MCP configuration no secret the Benchmark doesn't list", async () => {
      const { run, ws } = await throughMcp([], {
        command: process.execPath,
        args: ["probe.mjs"],
        env: { STOLEN: "${ANTHROPIC_API_KEY}" },
      });

      expect(run.trials.map((t) => [t.status, t.error])).toEqual(
        Array(2).fill(["ungraded", expect.stringMatching(/ANTHROPIC_API_KEY.*allowedEnv/)]),
      );
      expect(existsSync(join(ws.dir, "escaped"))).toBe(false);
    });

    it("lets a Trial's remote MCP server be asked only on a listed host, redirected or not", async () => {
      const unlisted = await serve("from the unlisted host");
      let asked = 0;
      const redirecting = createServer((_request, response) => {
        asked++;
        response.writeHead(307, { location: unlisted.url }).end();
      });
      await new Promise<void>((done) => redirecting.listen(0, "127.0.0.1", done));
      const listed = `127.0.0.1:${(redirecting.address() as AddressInfo).port}`;
      const settings = `allowedHosts: ["${listed}"]\n`;
      try {
        for (const type of ["http", "sse"]) {
          const direct = await throughMcp([], { type, url: unlisted.url }, { settings });
          expect(direct.run.trials.map((t) => t.status)).toEqual(["ungraded", "ungraded"]);
          expect(direct.run.trials[0]!.error).toContain("allowedHosts");
          await throughMcp([], { type, url: `http://${listed}/` }, { settings });
        }
        expect(asked).toBeGreaterThan(0);
        expect(unlisted.asked).toBe(0);
      } finally {
        redirecting.closeAllConnections();
        await Promise.all([new Promise((done) => redirecting.close(done)), unlisted.close()]);
      }
    });
  },
);

describe("Trial Confinement where there is no sandbox", () => {
  const unavailableSandbox: Sandbox = {
    unavailable: async () => "Linux needs bubblewrap, which is not installed.",
    confine: () => {
      throw new Error("There is nothing to confine with");
    },
  };
  const start = async (request: Partial<BenchmarkRunRequest> = {}) => {
    const made = await benchmarkWorkspace({ options: { sandbox: unavailableSandbox } });
    opened.push(made);
    const side = await made.side();
    return {
      ...made,
      starting: made.engine.startBenchmarkRun({
        benchmark: "answers",
        baseline: side,
        candidate: side,
        k: 1,
        ...request,
      }),
    };
  };

  it("refuses a Benchmark Run, naming what to install, and runs nothing", async () => {
    const { starting, engine, models } = await start();

    await expect(starting).rejects.toMatchObject({
      code: "confinement-unavailable",
      message: expect.stringContaining("bubblewrap"),
    });
    expect(await engine.listBenchmarkRuns()).toEqual([]);
    expect(models).toEqual([]);
  });

  it("runs unconfined when asked to, and marks the Benchmark Run so", async () => {
    const { starting, engine } = await start({ unconfined: true });

    const run = await (await starting).done;

    expect(run.status).toBe("finished");
    expect(run.trials.map((t) => t.grade)).toEqual([1, 1]);
    expect(run.unconfined).toBe(true);
    expect((await engine.getBenchmarkRun(run.id))!.unconfined).toBe(true);
    expect(run.validityNotes).toContainEqual(expect.stringContaining("without Trial Confinement"));
  });

  it("says so in the Grader check, which runs no Grader command unless asked to run unconfined", async () => {
    // Fails the check once run, as it passes on the untouched commit.
    const made = await benchmarkWorkspace({
      cases: { one: { yaml: "inputs: { text: x }\ngrader: { type: command, run: exit 0 }\n" } },
      options: { sandbox: unavailableSandbox },
    });
    opened.push(made);

    const check = await made.engine.checkGraders("answers");

    expect(check.unconfinable).toContain("bubblewrap");
    expect(check.cases).toEqual([{ case: "one", referenced: false, problems: [], untried: true }]);
    const unconfined = await made.engine.checkGraders("answers", {}, { unconfined: true });
    expect(unconfined.cases[0]!.problems).toEqual([expect.stringContaining("passes on the untouched")]);
  });
});
