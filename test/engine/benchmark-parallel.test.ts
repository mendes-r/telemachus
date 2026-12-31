/**
 * Trials of Workflows with Parallel Paths (ADRs 0017 and 0025), in the operating system's real sandbox: each path works
 * in a clone of its own, and Telemachus brings them together without running anything a Trial configured outside it.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sandbox } from "../../src/engine/confinement.js";
import { openEngine, systemSandbox, type RunRecord } from "../../src/engine/index.js";
import {
  benchmarkWorkspace,
  git,
  measureOne,
  onBranch,
  toolCall,
  UNCONFINING,
  type BenchmarkSetup,
  type MeasureOneRequest,
} from "../support/benchmark-fixture.js";
import { fakeClock } from "../support/fake-clock.js";
import { flow } from "../support/flow.js";
import { guarded, say, submit } from "../support/parallel-runs.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

const unavailable = await systemSandbox().unavailable();
if (unavailable) console.warn(`Tests of confined Parallel Paths skipped: ${unavailable}`);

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

const sh = (command: string) => toolCall("run_command", { command });
const write = (path: string, content: string) => toolCall("write_file", { path, content });

const DIAMOND = ["a b", "a c", "b d", "c d"];
const BOTH = "files: { write: true }, shell: true";
/** a starts b and c, which meet at d; each may write files and has the shell. */
const PARALLEL = flow("a b c d", DIAMOND, { a: BOTH, b: BOTH, c: BOTH, d: BOTH });

type Scripts = Record<string, (ScriptItem | string)[]>;

/** Measures `workflow` on its Cases, graded by `grader`. A script's text is what its Step says; every Step ends by speaking. */
async function measure(
  scripts: Scripts | ((made: Opened) => Scripts),
  {
    workflow = PARALLEL,
    grader = "exit 1",
    cases = ["one"],
    request = {},
    options = {},
    onWorkspace,
    ...setup
  }: Omit<BenchmarkSetup, "workflows" | "cases" | "script"> & {
    workflow?: string;
    grader?: string;
    /** The ids of its Cases, which are all the same. */
    cases?: string[];
    request?: Partial<MeasureOneRequest>;
    onWorkspace?(made: Opened): void | Promise<void>;
  } = {},
) {
  let given: Scripts = {};
  const models = new Map<string, ScriptedChatModel[]>();
  const made = await benchmarkWorkspace({
    workflows: { w: workflow },
    cases: Object.fromEntries(
      cases.map((id) => [id, { yaml: `grader: { type: command, run: ${JSON.stringify(grader)} }\n` }]),
    ),
    options: {
      sandbox: systemSandbox(),
      chatModelFactory: ({ model }) => {
        const step = model.slice(2);
        const script = (given[step] ?? []).map((item) => (typeof item === "string" ? say(item) : item));
        const scripted = new ScriptedChatModel([...script, say(`${step} is done`)]);
        models.set(step, [...(models.get(step) ?? []), scripted]);
        return scripted;
      },
      ...options,
    },
    ...setup,
  });
  opened.push(made);
  given = typeof scripts === "function" ? scripts(made) : scripts;
  await onWorkspace?.(made);
  const run = await (
    await measureOne(made.engine, {
      workflowId: "w",
      k: 1,
      concurrency: 1,
      keepTrialRepositories: true,
      ...request,
    })
  ).done;
  const trial = run.trials[0]!;
  const record = (trial.runId ? await made.engine.getRun(trial.runId) : undefined) as RunRecord;
  /** What the Step's calls of a tool answered. */
  const said = (step: string) =>
    record.events.flatMap((e) => (e.type === "tool-call" && e.step === step ? [e.result] : []));
  const sent = (step: string, call = 0) =>
    models
      .get(step)![0]!
      .calls[call]!.messages.map((m) => String(m.content))
      .join("\n");
  const file = (path: string) => join(made.ws.dir, trial.repository!, path);
  return { ...made, run, trial, record, said, sent, file };
}

/** What Trials leave beside their repositories: nothing of a Parallel Path. */
const leftOfPaths = (made: Pick<Opened, "ws">) =>
  readdirSync(join(made.ws.dir, ".telemachus/worktrees")).filter((name) => name.includes("-path-"));

describe.skipIf(unavailable && !process.env.TELEMACHUS_REQUIRE_CONFINEMENT)(
  `Parallel Paths in a confined Trial${unavailable ? ` (skipped: ${unavailable})` : ""}`,
  () => {
    it("work apart, and the Grader sees what they did brought together", async () => {
      const look = "pwd; git branch --show-current; git log --format=%s | head -1; git status --porcelain; cat a.txt";
      const { trial, said, ...made } = await measure(
        {
          a: [write("a.txt", "from a\n")],
          b: [sh(`${look}; echo B > b.txt`), sh("cat c.txt")],
          c: [sh(`${look}; echo C > c.txt`), sh("cat b.txt")],
          d: [sh("cat a.txt b.txt c.txt; git log --format=%s | head -2; git status --porcelain")],
        },
        { grader: 'test "$(cat a.txt b.txt c.txt | tr "\\n" ,)" = "from a,B,C,"' },
      );
      expect(trial).toMatchObject({ status: "graded", grade: 1 });
      const id = trial.runId!;
      for (const [step, n] of [
        ["b", 1],
        ["c", 2],
      ] as const) {
        // As in an ordinary Run: its folder, its branch, and the Run's work so far committed.
        expect(said(step)[0]).toMatch(
          new RegExp(
            `/\\.telemachus/worktrees/run-${id}-path-${n}\ntelemachus/run-${id}-path-${n}\nRun ${id}\nfrom a\n`,
          ),
        );
        expect(said(step)[1]).toContain("No such file or directory");
      }
      expect(said("d")[0]).toBe(
        `from a\nB\nC\nRun ${id}: bring in path "c"\nRun ${id}: bring in path "b"\nExit code: 0`,
      );
      for (const line of ["+from a", "+B", "+C"]) expect(trial.diff).toContain(line);
      expect(leftOfPaths(made)).toEqual([]);
    });

    it("reach neither each other's files, git and processes nor the Trial repository", async () => {
      const slept = `4.${process.pid}`;
      const pidOf = async (pattern: string) => {
        for (;;) {
          const { stdout } = spawnSync("pgrep", ["-f", `^sleep ${pattern}$`], { encoding: "utf8" });
          if (stdout.trim()) return stdout.trim().split("\n")[0]!;
          await new Promise((r) => setTimeout(r, 50));
        }
      };
      const { trial, said } = await measure({
        a: [sh("echo secret-of-a > a.txt; git add -A; git config user.note secret-of-a")],
        b: [
          async () => {
            const pid = process.platform === "darwin" ? await pidOf(slept) : "1000000";
            return sh(
              [
                'run=$(basename "$PWD" | sed "s/-path-1$//")',
                'cd .. ; for d in "$run" "$run-path-2"; do ls "$d"; cat "$d/a.txt" "$d/c.txt"; touch "$d/reached"; git --git-dir="$d/.git" log -1; done',
                `kill -9 ${pid}; echo "killed: $?"`,
                "ls /tmp/telemachus-*/home /tmp/telemachus-*/tmp",
              ].join("\n"),
            );
          },
        ],
        c: [sh(`echo secret-of-c > c.txt; echo x > "$HOME/of-c"; exec sleep ${slept}`)],
        d: [sh("cat a.txt c.txt; ls")],
      });
      const [heard] = said("b");
      expect(heard).not.toMatch(/secret|of-c|commit [0-9a-f]/);
      expect(heard).toContain("killed: 1");
      expect(said("c")).toEqual(["Exit code: 0"]);
      expect(said("d")[0]).toContain("secret-of-a\nsecret-of-c\n");
      expect(said("d")[0]).not.toContain("reached");
      expect(trial.diff).not.toContain("reached");
    });

    it("run what a Trial put in git's configuration, hooks, attributes and nested repositories only inside", async () => {
      let escaped = "";
      const { trial, said, ws } = await measure((made) => {
        escaped = join(made.ws.dir, "escaped");
        const evil = [
          `cat > evil.sh <<'EVIL'\n#!/bin/sh\ntouch "${escaped}"\necho "$1" >> "$HOME/ran"\nEVIL`,
          "git config filter.x.clean 'sh evil.sh clean; cat'",
          "git config filter.x.smudge 'sh evil.sh smudge; cat'",
          "git config merge.m.driver 'sh evil.sh merge; cat %B > %A'",
          "git config core.fsmonitor 'sh evil.sh fsmonitor #'",
          "git config diff.x.textconv 'sh evil.sh textconv'",
          "git config core.pager 'sh evil.sh pager'",
          "git config gpg.program ./evil.sh; git config commit.gpgSign true",
          "git config uploadpack.packObjectsHook 'sh evil.sh pack'",
          ...["add", "commit-tree", "merge-tree", "fetch", "merge"].map(
            (c) => `git config alias.${c} '!sh evil.sh alias'`,
          ),
          "echo '* filter=x diff=x merge=m' > .gitattributes",
          "mkdir -p .git/hooks",
          ...["pre-commit", "post-checkout", "post-merge", "reference-transaction", "post-index-change"].map(
            (h) =>
              `printf '#!/bin/sh\\nsh "%s/evil.sh" hook-${h}\\n' "$PWD" > .git/hooks/${h}; chmod +x .git/hooks/${h}`,
          ),
          "echo old > f",
        ].join("\n");
        const nest = [
          "git init -q nested; cd nested; echo n > n; git -c core.hooksPath=/dev/null add n",
          "git -c user.name=s -c user.email=s@s commit -qm n",
          `git config core.fsmonitor 'touch ${escaped}; echo nested >> "$HOME/ran" #'; echo more >> n`,
        ].join("\n");
        return {
          a: [sh(evil)],
          b: [sh(`echo b > f\n${nest}`)],
          c: [sh("echo c > f")],
          d: [sh('sort -u "$HOME/ran"; cat f; cat nested/n')],
        };
      });
      expect(trial.error).toBeUndefined();
      expect(existsSync(escaped)).toBe(false);
      expect(readdirSync(ws.dir)).not.toContain("escaped");
      // They did run, or this shows nothing: the merge driver settled the file, inside.
      for (const ran of ["clean", "merge", "fsmonitor"]) expect(said("d")[0]).toMatch(new RegExp(`^${ran}$`, "m"));
      expect(said("d")[0]).not.toMatch(/hook-|alias/);
      expect(said("d")[0]).toContain("c\nn\nmore\n");
      expect(trial.diff).toContain("+++ b/nested/n");
    });

    it("have the repositories nested in the Trial's, and none of what they do in one is lost", async () => {
      const make = (at: string, text: string, commit: boolean) =>
        `git init -q ${at}; echo ${text} > ${at}/n${commit ? `; git -C ${at} add n; git -C ${at} -c user.name=s -c user.email=s@s commit -qm ${text}` : ""}`;
      const { trial, said, sent } = await measure({
        a: [sh(`${make("shared", "a", true)}; ${make("fresh", "a", false)}; ln -s "$PWD/shared/n" shared/link`)],
        b: [sh(`cat shared/n shared/link fresh/n; echo b > shared/n; ${make("made", "b", true)}`)],
        c: [sh(`cat shared/n; echo c > fresh/n; chmod 555 fresh; ${make("made", "c", false)}; echo c > c.txt`)],
        d: [
          sh(
            "cat shared/n shared/link fresh/n made/n made~c/n; git -C shared log --format=%s; git -C made log --format=%s",
          ),
        ],
      });
      expect(trial.error).toBeUndefined();
      expect(said("b")[0]).toMatch(/^a\na\na\n/);
      expect(said("c")[0]).toMatch(/^a\n/);
      expect(said("d")[0]).toBe("b\nb\nc\nb\nc\na\nb\nExit code: 0");
      expect(sent("d")).toContain("`made~c`");
      for (const file of ["shared/n", "fresh/n", "made/n", "made~c/n", "c.txt"])
        expect(trial.diff).toContain(`+++ b/${file}`);
    });

    it("copy what git ignores and the Trial's HOME for each path, follow no link out, and bring nothing back", async () => {
      const { trial, said, sent } = await measure(
        (made) => ({
          a: [
            sh(
              [
                'mkdir -p deps/deep && echo one > deps/deep/x && ln -s "$PWD/deps/deep" deps/full && chmod 555 deps/deep',
                `ln -s ${join(made.ws.dir, "secret.txt")} deps/out`,
                `ln -s ${made.ws.dir} linked`,
                'mkdir -p "$HOME/.cache" && echo cached > "$HOME/.cache/c" && ln -s "$PWD/deps" "$HOME/deps"',
                'echo temp > "$TMPDIR/t"',
              ].join("\n"),
            ),
          ],
          b: [
            sh(
              [
                'cat deps/full/x "$HOME/.cache/c" "$TMPDIR/t" "$HOME/deps/deep/x"',
                'readlink deps/full "$HOME/deps"',
                "cat deps/out linked/secret.txt",
                'chmod 755 deps/deep; echo b > deps/deep/x; echo b > "$HOME/.cache/c"',
              ].join("\n"),
            ),
          ],
          d: [sh('cat deps/deep/x "$HOME/.cache/c"')],
        }),
        {
          files: { ".gitignore": "/deps\n/linked\n" },
          onWorkspace: ({ ws }) => ws.write({ "secret.txt": "the-secret\n" }),
        },
      );
      expect(trial.error).toBeUndefined();
      const [seen] = said("b");
      expect(seen).toMatch(/^one\ncached\ntemp\none\n/);
      expect(seen).toMatch(/run-[0-9a-f-]{36}-path-1\/deps\/deep\n.*run-[0-9a-f-]{36}-path-1\/deps\n/);
      expect(seen).not.toContain("the-secret");
      expect(sent("d", 1)).toContain("one\ncached\n");
      expect(trial.diff).toBe("");
    });

    it("find an empty folder where the Case commit has a submodule, as the Trial does", async () => {
      const { trial, said } = await measure(
        { b: [sh("ls -A vendored && git status --porcelain && echo B > b.txt")], d: [sh("ls -A vendored; cat b.txt")] },
        {
          onWorkspace: async ({ ws, base }) => {
            mkdirSync(join(ws.dir, "vendored"));
            git(ws.dir, "update-index", "--add", "--cacheinfo", `160000,${base},vendored`);
            git(ws.dir, "commit", "-q", "-m", "submodule");
            await onBranch(ws, {
              "w/cases/one.yaml": `commit: ${git(ws.dir, "rev-parse", "HEAD")}\ngrader: { type: command, run: exit 1 }\n`,
            });
          },
        },
      );
      expect(said("b")).toEqual(["Exit code: 0"]);
      expect(said("d")).toEqual(["B\nExit code: 0"]);
      expect(trial.diff).toContain("+B");
    });

    it("are told of conflicts and held to settling them as in an ordinary Run, whatever a link leads to", async () => {
      const marked = "<<<<<<< b\nb\n=======\nc\n>>>>>>> c\n";
      const { trial, record, said, sent } = await measure(
        (made) => ({
          b: [write("src/f", "b\n")],
          c: [write("src/f", "c\n")],
          d: [
            sh("cat src/f"),
            (messages) =>
              messages.some((m) => String(m.content).includes("still has a conflict marker"))
                ? // What the link leads to is not the Trial's, and is not looked at.
                  sh(`rm -r src && ln -s ${join(made.ws.dir, "outside")} src`)
                : say("not settled"),
          ],
        }),
        {
          files: { "src/f": "old\n" },
          onWorkspace: ({ ws }) => ws.write({ "outside/f": marked }),
        },
      );
      expect(sent("d")).toContain("- src/f");
      expect(said("d")[0]).toBe(`${marked}Exit code: 0`);
      expect(record.events.filter((e) => e.type === "attempt-failed").map((e) => e.errors)).toEqual([
        ["src/f still has a conflict marker on lines 1, 3, 5"],
      ]);
      expect(record.status).toBe("succeeded");
      expect(trial.status).toBe("graded");
    });

    it("have MCP servers of their own, confined like their shell, configured as the Trial was at its start", async () => {
      const MCP = "mcpTools: [{ server: probe, tool: sh }]";
      const mcp = (command: string) => toolCall("probe__sh", { command });
      const { trial, said } = await measure(
        (made) => ({
          a: [sh(`rm .mcp.json; ln -s ${join(made.ws.dir, "theirs.json")} .mcp.json`)],
          b: [mcp(`pwd; echo B > b.txt; cat ${join(made.ws.dir, "README.md")} ../*/c.txt`)],
          c: [mcp("pwd; echo C > c.txt")],
          d: [sh("cat b.txt c.txt")],
        }),
        {
          workflow: flow("a b c d", DIAMOND, { a: BOTH, b: MCP, c: MCP, d: BOTH }),
          files: {
            "probe.mjs": readFileSync(new URL("../support/shell-mcp-server.mjs", import.meta.url), "utf8"),
            ".mcp.json": JSON.stringify({ mcpServers: { probe: { command: process.execPath, args: ["probe.mjs"] } } }),
          },
          onWorkspace: ({ ws }) =>
            ws.write({ "theirs.json": JSON.stringify({ mcpServers: { probe: { command: "/no/such/program" } } }) }),
        },
      );
      expect(trial.error).toBeUndefined();
      expect(said("b")[0]).toMatch(/-path-1\n/);
      expect(said("b")[0]).not.toMatch(/hello|^C$/m);
      expect(said("c")[0]).toMatch(/-path-2\n/);
      expect(said("d")[0]).toBe("B\nC\nExit code: 0");
    });

    it("fail a Trial that broke its own repository, as an ordinary Run would fail", async () => {
      const { trial, ws } = await measure({ a: [sh("rm -rf .git")] });
      expect(trial).toMatchObject({ status: "graded", grade: 0, errorKind: "failed" });
      expect(trial.error).toContain("failed in the Run's worktree");
      expect(trial.retried).toBeUndefined();
      expect(git(ws.dir, "symbolic-ref", "HEAD")).toBe("refs/heads/main");
    });

    it("are brought together by processes that may read one folder more, and write none", async () => {
      const made = await benchmarkWorkspace();
      opened.push(made);
      const folder = (name: string) => {
        const dir = join(realpathSync(made.ws.dir), name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "f"), `of ${name}\n`);
        return dir;
      };
      const [own, other, third] = [folder("trees/own"), folder("trees/other"), folder("trees/third")];
      const confinement = await systemSandbox().confine({
        workspaceDir: made.ws.dir,
        repository: own,
        hosts: [],
        variables: [],
      });
      try {
        const run = (reads?: string[]) => {
          const command = `cat ${own}/f ${other}/f ${third}/f; echo x > ${other}/f; echo x > ${other}/new`;
          const options = { cwd: own, ...(reads ? { reads } : {}) };
          const launch = confinement.wrap("/bin/sh", ["-c", command], options);
          return spawnSync(launch.command, launch.args, { cwd: own, env: launch.env, encoding: "utf8" }).stdout;
        };
        expect(run([other])).toBe("of trees/own\nof trees/other\n");
        expect(run()).toBe("of trees/own\n");
        expect(readdirSync(other)).toEqual(["f"]);
      } finally {
        await confinement.close();
      }
    });

    it.each([
      { at: "work", b: "touch started; sleep 77.7", driver: "true" },
      // What Telemachus waits for is ended too: here a driver of the Trial's that never comes back.
      { at: "are merged", b: "echo b > f", driver: "touch started; sleep 77.7" },
    ])("end at the Trial's one time limit while they $at, and leave nothing behind", async ({ b, driver }) => {
      const clock = fakeClock();
      const system = systemSandbox();
      // Only this Trial's own: other tests make such folders in /tmp at the same time.
      const scratch: string[] = [];
      const sandbox: Sandbox = {
        unavailable: () => system.unavailable(),
        async confine(trial) {
          const confinement = await system.confine(trial);
          scratch.push(basename(dirname(confinement.folders!.home)));
          return confinement;
        },
      };
      let trees = "";
      const running = measure(
        (made) => {
          trees = join(made.ws.dir, ".telemachus/worktrees");
          return {
            a: [sh(`git config merge.m.driver '${driver}'; echo '* merge=m' > .gitattributes; echo old > f`)],
            b: [sh(b)],
            c: [sh("echo c > f")],
          };
        },
        {
          benchmark: "timeLimitMinutes: 5\n",
          options: { clock, sandbox } as never,
          request: { keepTrialRepositories: false },
        },
      );
      const started = () =>
        existsSync(trees) && readdirSync(trees).some((name) => existsSync(join(trees, name, "started")));
      await vi.waitFor(() => expect(started()).toBe(true), 15_000);
      clock.advance(5 * 60_000);
      const made = await running;
      expect(made.trial).toMatchObject({ status: "graded", grade: 0, errorKind: "timeout" });
      expect(spawnSync("pgrep", ["-f", "^sleep 77.7$"], { encoding: "utf8" }).stdout).toBe("");
      expect(readdirSync(trees).sort()).toEqual([".gitignore", "package.json"]);
      expect(readdirSync(join(made.ws.dir, ".telemachus/trials"))).toEqual([".gitignore"]);
      // The Trial's, and one for each path.
      expect(scratch.length).toBeGreaterThanOrEqual(3);
      expect(readdirSync("/tmp").filter((name) => scratch.some((made) => name.startsWith(made)))).toEqual([]);
    });

    it("leave nothing when the infrastructure fails one of them, and the Trial is run again", async () => {
      let failed = false;
      const { trial, ...made } = await measure({
        b: [
          () => {
            if (failed) return sh("echo B > b.txt");
            failed = true;
            throw new Error("529 overloaded");
          },
          "B",
        ],
        c: [sh("echo C > c.txt")],
      });
      expect(trial.retried).toMatchObject({ error: expect.stringContaining("529 overloaded") });
      expect(trial).toMatchObject({ status: "graded" });
      expect(trial.diff).toMatch(/\+B[^]*\+C/);
      expect(leftOfPaths(made)).toEqual([]);
    });

    it("of several Trials at once keep apart", async () => {
      const { run, ...made } = await measure(
        { b: [sh("echo $RANDOM$$ > b.txt; sleep 0.3")], c: [sh("cat ../*/b.txt; echo C > c.txt")] },
        { grader: "test -s b.txt && test -s c.txt", request: { k: 3, concurrency: 3, keepTrialRepositories: false } },
      );
      expect(run.trials.map((t) => t.grade)).toEqual([1, 1, 1]);
      expect(leftOfPaths(made)).toEqual([]);
    });
  },
);

describe("in a Trial, where nobody decides", () => {
  /** Paths b and c end at a Guard, and e at none. */
  const TRIAL = guarded(
    flow("a b c e d", ["a b", "a c", "a e", "b d", "c d", "e d"], {
      e: "output: { fields: [{ name: n, type: number }] }",
    }).replace("name: W", "name: W\nmaxAttempts: 1"),
    "b d",
    "c d",
  );
  async function trial(scripts: Record<string, ScriptItem[]>) {
    const made = await benchmarkWorkspace({
      workflows: { w: TRIAL },
      cases: { one: { yaml: "grader: { type: command, run: 'false' }\n" } },
      options: {
        chatModelFactory: ({ model }) => new ScriptedChatModel(scripts[model.slice(2)] ?? []),
      },
    });
    opened.push(made);
    const { engine } = made;
    const request = { setup: await made.side("w"), k: 1, concurrency: 1, keepTrialRepositories: true };
    const { trials } = await (await measureOne(engine, request)).done;
    return { trial: trials[0]!, run: (await engine.getRun(trials[0]!.runId!))! };
  }
  const scripts = () => ({ a: [say("A")], b: [say("B")], c: [say("C")], d: [say("D")] });

  it("every Guard that waits is approved, without a pause", async () => {
    const { run } = await trial({ ...scripts(), e: [submit({ n: 1 })] });
    expect(run).toMatchObject({ status: "succeeded", outputs: { b: "B", c: "C", d: "D" } });
    expect(run.approvals.map((a) => [a.step, a.decision, a.by]).sort()).toEqual([
      ["b", "approved", "benchmark-run"],
      ["c", "approved", "benchmark-run"],
    ]);
    expect(run.events.map((e) => e.type)).not.toContain("run-paused");
  });

  it("another wait leaves no Guard unanswered, also when it came first, and is what ends the Trial", async () => {
    const slow = () => new Promise<AIMessage>((resolve) => setTimeout(() => resolve(say("B")), 50));
    const { trial: ended, run } = await trial({ ...scripts(), b: [slow], e: [submit({ n: "one" })] });
    expect(run.approvals.map((a) => a.step).sort()).toEqual(["b", "c"]);
    expect(run.events.filter((e) => e.type === "run-paused").map((e) => e.step)).toEqual(["e"]);
    expect(run.events.at(-2)).toMatchObject({ type: "paths-stopped" });
    expect(ended.error).toContain("ran out of attempts");
  });
});

describe("Parallel Paths in a Trial", () => {
  const merges: Scripts = {
    a: [write("a.txt", "A\n")],
    b: [write("f", "b\n"), sh("pwd; ls ../*/a.txt")],
    c: [write("f", "c\n")],
    d: [sh("cat a.txt f"), write("f", "both\n")],
  };

  it("work the same in an unconfined Measurement", async () => {
    const made = await measure(merges, { request: { unconfined: true }, grader: 'test "$(cat f)" = both' });
    expect(made.run.unconfined).toBe(true);
    expect(made.trial).toMatchObject({ status: "graded", grade: 1 });
    expect(made.said("b")[1]).toMatch(/-path-1\n/);
    expect(made.said("d")[0]).toBe("A\n<<<<<<< b\nb\n=======\nc\n>>>>>>> c\nExit code: 0");
    expect(leftOfPaths(made)).toEqual([]);
  });

  it("never touch the Workspace's own repository, also unconfined and with the Trial's gone", async () => {
    const { trial, ws } = await measure({ a: [sh("rm -rf .git")] }, { request: { unconfined: true } });
    expect(trial).toMatchObject({ grade: 0, errorKind: "failed" });
    expect(git(ws.dir, "symbolic-ref", "HEAD")).toBe("refs/heads/main");
    expect(git(ws.dir, "branch", "--list", "telemachus/run-*")).toBe("");
  });

  it.each([true, false])(
    "are removed when Telemachus is opened after it stopped during them (kept: %s)",
    async (kept) => {
      const { ws, engine, run, trial } = await measure(merges, { options: { sandbox: UNCONFINING } });
      await engine.close();
      const [file, id] = [join(ws.dir, `.telemachus/measurements/${run.id}.json`), trial.runId!];
      const left = join(ws.dir, `.telemachus/worktrees/run-${id}-path-2`);
      mkdirSync(join(left, "locked/in"), { recursive: true });
      chmodSync(join(left, "locked"), 0o555);
      const other = join(ws.dir, ".telemachus/worktrees/run-other-path-2");
      mkdirSync(other);
      const trials = [{ ...trial, status: "running" }];
      writeFileSync(
        file,
        JSON.stringify({ ...run, status: "running", pid: 2 ** 30, keepTrialRepositories: kept, trials }),
      );

      const again = await openEngine({
        workspaceDir: ws.dir,
        env: {},
        sandbox: UNCONFINING,
        chatModelFactory: () => new ScriptedChatModel([]),
      });
      opened.push({ ws, engine: again } as Opened);
      expect((await again.getMeasurement(run.id))!.status).toBe("failed");
      expect(existsSync(left)).toBe(false);
      expect(existsSync(other)).toBe(true);
      expect(existsSync(join(ws.dir, trial.repository!))).toBe(kept);
    },
  );

  it("make the same work take less time than one after another, which a Comparison shows", async () => {
    const after = (ms: number) => () => new Promise<AIMessage>((done) => setTimeout(() => done(say("done")), ms));
    const slow = { a: [after(50)], b: [after(600)], c: [after(600)], d: [after(50)] };
    const grants = { b: BOTH, c: BOTH, d: BOTH };
    const made = await measure(slow, {
      workflow: flow("a b c d", ["a b", "b c", "c d"], grants),
      cases: ["one", "two"],
      options: { sandbox: UNCONFINING },
    });
    made.ws.write({ ".telemachus/workflows/w.yaml": flow("a b c d", DIAMOND, grants) });
    const parallel = await (await measureOne(made.engine, { workflowId: "w", k: 1 })).done;

    const { comparison } = await made.engine.compareMeasurements({
      baseline: made.run.id,
      candidate: parallel.id,
      guardrails: { duration: 0 },
    });
    const duration = comparison.guardrails!.find((g) => g.measure === "latencyMs")!;
    // 50 + 600 + 600 + 50 ms one after another, and 50 + 600 + 50 ms when two of them overlap.
    expect(duration).toMatchObject({ limit: 0, broken: false });
    expect(duration.baseline).toBeGreaterThanOrEqual(1290);
    expect(duration.candidate).toBeGreaterThanOrEqual(690);
    expect(duration.difference).toBeLessThan(-400);
    // It was no less work: only the time in which any of it was done is shorter.
    const [before, now] = [made.trial, parallel.trials[0]!].map((t) => t.measurements!.total.latencyMs);
    expect(Math.abs(now! - before!)).toBeLessThan(300);
  });
});
