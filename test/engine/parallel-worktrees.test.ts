import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { makeWritable } from "../../src/engine/confinement.js";
import { openEngine, type Engine, type RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { decides, flow } from "../support/flow.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace | undefined;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  // A Step may have made folders read-only.
  if (ws) await makeWritable(ws.dir);
  ws?.cleanup();
  ws = undefined;
});

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: ws!.dir,
    encoding: "utf8",
    stdio: "pipe",
  }).trim();
const branches = (pattern: string) => git("branch", "--format=%(refname:short)", "--list", pattern);

/**
 * Opens the engine on a Workspace of `files`, or on the same one again: as after a restart. The Model of a Step is
 * `m-<step>`. `workspace` is the Workspace's folder in the repository.
 */
async function open(
  yaml: string,
  scripts: Record<string, ScriptItem[]>,
  files: Record<string, string> = {},
  workspace = "",
) {
  await engine?.close();
  ws ??= createFixtureWorkspace({ [join(workspace, ".telemachus/workflows/w.yaml")]: yaml, ...files });
  const models = Object.fromEntries(Object.entries(scripts).map(([id, s]) => [`m-${id}`, new ScriptedChatModel(s)]));
  engine = await openEngine({
    workspaceDir: join(ws.dir, workspace),
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
  });
  return {
    engine,
    sent: (step: string, call: number) =>
      models[`m-${step}`]!.calls[call]!.messages.map((x) => String(x.content)).join("\n"),
  };
}

const say = (text: string) => new AIMessage(text);
const call = (name: string, args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name, args, id: "t" }] });
const write = (path: string, content: string) => call("write_file", { path, content });
const read = (path: string) => call("read_file", { path });
const sh = (command: string) => call("run_command", { command });
const submit = (args: Record<string, unknown>) => call("extract", args);
/** What the Step's calls of a tool answered. */
const results = (run: RunRecord, step: string) =>
  run.events.flatMap((e) => (e.type === "tool-call" && e.step === step ? [e.result] : []));
const guarded = (yaml: string, ...transitions: string[]) =>
  transitions.reduce((y, t) => {
    const [from, to] = t.split(" ");
    return y.replace(`from: ${from}, to: ${to}`, `$&, guard: { type: operator-approval }`);
  }, yaml);
function signal() {
  let done!: () => void;
  const reached = new Promise<void>((resolve) => (done = resolve));
  return { reached, done: () => done() };
}

const DIAMOND = ["a b", "a c", "b d", "c d"];
const WRITES = "files: { write: true }";
const SHELL = "shell: true";
/** a starts b and c, which meet at d. */
const diamond = (grants: Record<string, string>) => flow("a b c d", DIAMOND, { d: WRITES, ...grants });
const inRun = (run: RunRecord, path: string) => join(ws!.dir, run.worktree!, path);

describe("paths that could change files", () => {
  it("work apart from each other on what the Run had changed, and their work is brought together", async () => {
    const both = [signal(), signal()];
    const { engine } = await open(diamond({ a: WRITES, b: WRITES, c: WRITES }), {
      a: [write("shared.txt", "from a\n"), say("A")],
      b: [write("b.txt", "B\n"), () => (both[0]!.done(), both[1]!.reached.then(read("c.txt"))), say("B")],
      c: [
        read("shared.txt"),
        write("c.txt", "C\n"),
        () => (both[1]!.done(), both[0]!.reached.then(read("b.txt"))),
        say("C"),
      ],
      d: [read("b.txt"), read("c.txt"), say("D")],
    });
    const run = await (await engine.startRun("w", {})).done;
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("succeeded");
    // Neither saw what the other had written by then.
    expect(results(run, "b")[1]).toMatch(/^Error/);
    expect(results(run, "c")[0]).toContain("from a");
    expect(results(run, "c")[2]).toMatch(/^Error/);
    expect(results(run, "d")).toEqual([expect.stringContaining("B"), expect.stringContaining("C")]);
    const diff = await engine.runDiff(run.id);
    for (const file of ["shared.txt", "b.txt", "c.txt"]) expect(diff).toContain(`+++ b/${file}`);
    // Merged, they are gone, and so is their place in the record.
    expect(branches("telemachus/*")).toBe(run.branch);
    expect(readdirSync(join(ws!.dir, ".telemachus/worktrees")).sort()).toEqual([".gitignore", `run-${run.id}`]);
    expect(run.pathWorktrees).toBeUndefined();
  });
});

/** A Step's model that says how far it is, and waits. */
const paces = () => {
  const [here, go] = [signal(), signal()];
  return {
    here: here.reached,
    go: go.done,
    item: (next: () => AIMessageChunk) => () => (here.done(), go.reached.then(next)),
  };
};

describe("where a path works", () => {
  it("is the Run's worktree when it can't change files", async () => {
    const c = paces();
    const { engine } = await open(diamond({ b: "files: {}", c: WRITES, a: WRITES }), {
      a: [write("a.txt", "from a\n"), say("A")],
      b: [read("a.txt"), say("B")],
      c: [c.item(write("c.txt", "C\n")), say("C")],
      d: [say("D")],
    });
    const run = await engine.startRun("w", {});
    await c.here;
    const { pathWorktrees } = (await engine.getRun(run.id))!;
    expect(pathWorktrees).toMatchObject([
      { first: "c", branch: `telemachus/run-${run.id}-path-2`, worktree: `.telemachus/worktrees/run-${run.id}-path-2` },
    ]);
    c.go();
    const record = await run.done;
    expect(record.status).toBe("succeeded");
    expect(results(record, "b")).toEqual(["from a\n"]);
    expect(await engine.runDiff(run.id)).toContain("+++ b/c.txt");
  });

  const SHELL_SERVER = readFileSync(new URL("../support/shell-mcp-server.mjs", import.meta.url), "utf8");
  const MCP = {
    "server.mjs": SHELL_SERVER,
    ".mcp.json": JSON.stringify({ mcpServers: { box: { command: process.execPath, args: ["server.mjs"] } } }),
  };
  const mcp = (command: string) => call("box__sh", { command });

  it("is its own for the shell and for stdio MCP servers too, also after a pause and a restart", async () => {
    const yaml = guarded(
      flow("a b b2 c d", ["a b", "b b2", "b2 d", "a c", "c d"], {
        b: "mcpTools: [{ server: box, tool: sh }]",
        b2: "mcpTools: [{ server: box, tool: sh }]",
        c: SHELL,
        d: WRITES,
      }),
      "b b2",
    );
    const { engine } = await open(
      yaml,
      { a: [say("A")], b: [mcp("pwd; echo 1 > b.txt"), say("B")], c: [sh("pwd; echo c > c.txt"), say("C")] },
      MCP,
    );
    const paused = await (await engine.startRun("w", {})).done;
    expect(paused.status).toBe("paused");
    const at = (n: number) => realpathSync(join(ws!.dir, `.telemachus/worktrees/run-${paused.id}-path-${n}`));
    expect(results(paused, "b")[0]).toContain(`${at(1)}\n`);
    expect(results(paused, "c")[0]).toContain(`${at(2)}\n`);
    // The path that has arrived waits for the other, its work kept.
    expect(paused.pathWorktrees!.map((p) => p.first)).toEqual(["b", "c"]);
    expect(await engine.runPathDiff(paused.id, "c")).toContain("+++ b/c.txt");

    const again = await open(yaml, { b2: [mcp("pwd; cat b.txt; echo 2 >> b.txt"), say("B2")], d: [say("D")] });
    const folder = at(1);
    const run = await (await again.engine.approveRun(paused.id)).done;
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("succeeded");
    expect(results(run, "b2")[0]).toContain(`${folder}\n1\n`);
    expect(readFileSync(inRun(run, "b.txt"), "utf8")).toBe("1\n2\n");
    expect(readFileSync(inRun(run, "c.txt"), "utf8")).toBe("c\n");
  });

  it("fails the Run, and keeps what the others did, when one of its MCP servers doesn't start", async () => {
    const { engine } = await open(
      diamond({ b: "mcpTools: [{ server: box, tool: sh }]", c: WRITES }),
      { a: [say("A")], c: [write("c.txt", "C\n"), () => new Promise<never>(() => {})] },
      { ".mcp.json": JSON.stringify({ mcpServers: { box: { command: "/no/such/program" } } }) },
    );
    const run = await (await engine.startRun("w", {})).done;
    expect(run).toMatchObject({ status: "failed", error: expect.stringContaining('"box" failed to start') });
  });
});

describe("files git ignores", () => {
  const FILES = { ".gitignore": "/dep s/\n*.log\n.telemachus/runs\n/linked/\n" };

  it("are copied to each path, as they are, and nothing a path does to them comes back", async () => {
    const make = [
      "mkdir -p 'dep s/deep/.telemachus' .telemachus/runs linked/tree sub",
      "echo one > 'dep s/deep/a b.js'",
      "printf '#!/bin/sh\\necho ran' > 'dep s/run'",
      "chmod 755 'dep s/run'",
      "ln -s deep/'a b.js' 'dep s/near'",
      `ln -s "$PWD/dep s/deep" 'dep s/full'`,
      "ln -s /etc/hosts 'dep s/out'",
      "mkfifo 'dep s/pipe'",
      "echo x > 'dep s/deep/.telemachus/secret'",
      "echo x > .telemachus/runs/r.json",
      "echo x > sub/s.log",
      // Another worktree's: its state is shared with the one it is copied from.
      "echo 'gitdir: /somewhere' > linked/tree/.git",
      "chmod 555 'dep s/deep'",
    ].join(" && ");
    const look = [
      "cat 'dep s/near' 'dep s/full/a b.js' sub/s.log",
      "'./dep s/run'",
      "readlink 'dep s/out'",
      "ls -A .telemachus 'dep s/deep'",
      "ls -A linked",
      "test ! -e 'dep s/pipe' && echo no pipe",
      "chmod 755 'dep s/full/' && echo b > 'dep s/full/a b.js'",
      "echo new > 'dep s/new'",
    ].join("; ");
    const { engine } = await open(
      diamond({ a: SHELL, b: SHELL, d: "files: { write: true }, shell: true" }),
      {
        a: [sh(make), say("A")],
        b: [sh(look), say("B")],
        c: [say("C")],
        d: [sh("cat 'dep s/deep/a b.js'; ls 'dep s'"), say("D")],
      },
      FILES,
    );
    const run = await (await engine.startRun("w", {})).done;
    expect(run.error).toBeUndefined();
    expect(results(run, "a")[0]).toContain("Exit code: 0");
    const seen = results(run, "b")[0]!;
    expect(seen).toContain("one\none\nx\nran\n/etc/hosts\n");
    expect(seen).toContain("no pipe");
    expect(seen).not.toMatch(/runs|secret|tree/);
    const after = results(run, "d")[0]!;
    expect(after).toMatch(/^one\n/);
    expect(after).not.toContain("new");
    expect(await engine.runDiff(run.id)).toBe("");
    // What a Step made read-only does not keep the worktree.
    expect(run.pathWorktrees).toBeUndefined();
  });
});

describe("changes that conflict", () => {
  const CLASH = diamond({ b: WRITES, c: WRITES });
  const FILE = { "src/the file.md": "Title\n=======\nold\n" };
  const settled = write("src/the file.md", "Title\n=======\nboth\n");
  const paths = (first: "b" | "c") => {
    const other = signal();
    const [early, late] = [() => (other.done(), say("done")), () => other.reached.then(() => say("done"))];
    return {
      a: [say("A")],
      b: [write("src/the file.md", "Title\n=======\nfrom b\n"), first === "b" ? early : late],
      c: [write("src/the file.md", "Title\n=======\nfrom c\n"), first === "c" ? early : late],
    };
  };

  it.each(["b", "c"] as const)(
    "are told to the Joining Step, the same whichever path was first (%s)",
    async (first) => {
      const { engine, sent } = await open(
        CLASH,
        { ...paths(first), d: [read("src/the file.md"), settled, say("D")] },
        FILE,
      );
      const run = await (await engine.startRun("w", {})).done;
      expect(run.status).toBe("succeeded");
      expect(sent("d", 0)).toContain("conflict markers");
      expect(sent("d", 0)).toContain("- src/the file.md");
      expect(results(run, "d")[0]).toBe("Title\n=======\n<<<<<<< b\nfrom b\n=======\nfrom c\n>>>>>>> c\n");
      expect(run.measurements.steps.d!.attempts).toBe(1);
    },
  );

  it("are tried again while a marker is left, told where, and pause the Run when attempts run out", async () => {
    const yaml = CLASH.replace("name: W", "name: W\nmaxAttempts: 2");
    const half = write("src/the file.md", "Title\n=======\n\n<<<<<<< b\nfrom b\n");
    const { engine, sent } = await open(yaml, { ...paths("b"), d: [say("D1"), half, say("D2")] }, FILE);
    const paused = await (await engine.startRun("w", {})).done;
    expect(paused.status).toBe("paused");
    expect(paused.pauses).toMatchObject([{ kind: "exhausted", step: "d" }]);
    const failed = paused.events.filter((e) => e.type === "attempt-failed");
    // The heading's line of equals signs is the file's own, so of those only the marks are named.
    expect(failed.map((e) => e.errors)).toEqual([
      ["src/the file.md still has a conflict marker on lines 3, 7"],
      ["src/the file.md still has a conflict marker on line 4"],
    ]);
    expect(sent("d", 1)).toContain("src/the file.md still has a conflict marker on lines 3, 7");
    expect(sent("d", 1)).not.toContain("did not match the Output");

    // The merge is not made again: what the Joining Step had settled by then is still so.
    const again = await open(yaml, { d: [read("src/the file.md"), settled, say("D3")] });
    const run = await (await again.engine.resumeRun(paused.id)).done;
    expect(run.status).toBe("succeeded");
    expect(again.sent("d", 0)).toContain("- src/the file.md");
    expect(results(run, "d").at(-2)).toBe("Title\n=======\n\n<<<<<<< b\nfrom b\n");
  });

  it("name every path that took part when there are more than two", async () => {
    const line = (text: string) => [write("f", `${text}\n`), say(text)];
    const { engine } = await open(
      flow("a b c e d", ["a b", "a c", "a e", "b d", "c d", "e d"], { b: WRITES, c: WRITES, e: WRITES, d: WRITES }),
      { a: [say("A")], b: line("B"), c: line("C"), e: line("E"), d: [read("f"), write("f", "all\n"), say("D")] },
      { f: "old\n" },
    );
    const run = await (await engine.startRun("w", {})).done;
    expect(run.status).toBe("succeeded");
    expect(results(run, "d")[0]).toMatch(
      /^<<<<<<< b, c\n<<<<<<< b\nB\n=======\nC\n>>>>>>> c\n=======\nE\n>>>>>>> e\n$/,
    );
  });

  it("without markers keep the Run's version, and are named to the Joining Step", async () => {
    const { engine, sent } = await open(
      diamond({ b: SHELL, c: SHELL }),
      {
        a: [say("A")],
        b: [sh("printf '\\0b' > bin; echo b > kept; rm gone"), say("B")],
        c: [sh("printf '\\0c' > bin; rm kept; echo c > gone"), say("C")],
        d: [say("D")],
      },
      { bin: "\0old", kept: "old\n", gone: "old\n" },
    );
    const run = await (await engine.startRun("w", {})).done;
    expect(run.status).toBe("succeeded");
    expect(readFileSync(inRun(run, "bin"), "latin1")).toBe("\0b");
    expect(readFileSync(inRun(run, "kept"), "utf8")).toBe("b\n");
    expect(existsSync(inRun(run, "gone"))).toBe(false);
    expect(sent("d", 0)).toContain('- bin: changed in "b" and in "c"');
    expect(sent("d", 0)).toContain('- kept: changed in "b", and deleted or renamed in "c"');
    expect(sent("d", 0)).toContain('- gone: deleted or renamed in "b", and changed in "c"');
    expect(sent("d", 0)).not.toContain("<<<<<<<");
    // What was left out can still be read where the Step is told.
    const show = /git show (\w+):"gone"/.exec(sent("d", 0))!;
    expect(git("show", `${show[1]}:gone`)).toBe("c");
  });
});

describe("a Run that ends before its paths have joined", () => {
  it("keeps what each path changed until it is discarded", async () => {
    const wrote = signal();
    const { engine } = await open(diamond({ b: WRITES, c: WRITES }), {
      a: [say("A")],
      b: [write("b.txt", "B\n"), () => (wrote.done(), new Promise<never>(() => {}))],
      c: [() => wrote.reached.then(() => Promise.reject(new Error("model down")))],
    });
    const run = await (await engine.startRun("w", {})).done;
    expect(run.status).toBe("failed");
    // c changed nothing, so there is nothing of it to keep.
    expect(run.pathWorktrees).toMatchObject([{ first: "b" }]);
    expect(branches("telemachus/*-path-*")).toBe(`telemachus/run-${run.id}-path-1`);
    expect(await engine.runPathDiff(run.id, "b")).toContain("+B");
    expect(await engine.runDiff(run.id)).toBe("");
    await expect(engine.runPathDiff(run.id, "c")).rejects.toMatchObject({ code: "unknown-parallel-path" });
    expect(git("status", "--porcelain")).toBe("");

    await engine.discardRun(run.id);
    expect(branches("telemachus/*")).toBe("");
    expect(readdirSync(join(ws!.dir, ".telemachus/worktrees"))).toEqual([".gitignore"]);
    expect((await engine.getRun(run.id))!.pathWorktrees).toBeUndefined();
  });

  it("keeps it when it is cancelled, and its branches when it is deleted", async () => {
    const wrote = signal();
    const { engine } = await open(diamond({ b: WRITES }), {
      a: [say("A")],
      b: [write("b.txt", "B\n"), () => (wrote.done(), new Promise<never>(() => {}))],
      c: [say("C")],
    });
    const run = await engine.startRun("w", {});
    await wrote.reached;
    const record = await engine.cancelRun(run.id);
    expect(record.status).toBe("cancelled");
    expect(await engine.runPathDiff(run.id, "b")).toContain("+B");
    await engine.deleteRun(run.id);
    expect(branches("telemachus/*").split("\n")).toHaveLength(2);
    expect(readdirSync(join(ws!.dir, ".telemachus/worktrees"))).toEqual([".gitignore"]);
  });

  it("is not left half merged when it is cancelled as the last path arrives", async () => {
    const { engine } = await open(diamond({ b: WRITES, c: WRITES }), {
      a: [say("A")],
      b: [write("b.txt", "B\n"), say("B")],
      c: [write("c.txt", "C\n"), say("C")],
      d: [() => new Promise<never>(() => {})],
    });
    const run = await engine.startRun("w", {});
    const arrived = new Set<string>();
    await new Promise<void>((resolve) => {
      void engine.subscribe(run.id, (e) => {
        if (e.type === "step-output") arrived.add(e.step);
        if (arrived.size === 3) resolve();
      });
    });
    const record = await engine.cancelRun(run.id);
    expect(record.status).toBe("cancelled");
    // Either both are merged and gone, or both are kept.
    const diff = await engine.runDiff(run.id);
    const kept = record.pathWorktrees?.map((p) => p.first) ?? [];
    expect(kept).toEqual(diff === "" ? ["b", "c"] : []);
    if (diff !== "") expect(diff).toMatch(/\+B[^]*\+C/);
    expect(branches("telemachus/*-path-*").split("\n").filter(Boolean)).toHaveLength(kept.length);
  });

  it("keeps what is not merged, and only that, when Telemachus stopped during it", async () => {
    const c = paces();
    const { engine } = await open(diamond({ b: WRITES, c: WRITES }), {
      a: [say("A")],
      b: [write("b.txt", "B\n"), say("B")],
      c: [write("c.txt", "C\n"), c.item(() => new AIMessageChunk("C"))],
    });
    const run = await engine.startRun("w", {});
    await c.here;
    const file = join(ws!.dir, `.telemachus/runs/${run.id}.json`);
    const during = JSON.parse(readFileSync(file, "utf8")) as RunRecord;
    const ended = await engine.cancelRun(run.id);
    await engine.close();
    expect(ended.pathWorktrees!.map((p) => p.first)).toEqual(["b", "c"]);
    // As if it had stopped with b merged and not yet removed, and with a path listed and not yet made.
    const [b, kept] = during.pathWorktrees!;
    git("-C", during.worktree!, "merge", "-q", b!.branch);
    during.pathWorktrees = [b!, kept!, { ...b!, first: "x", branch: `${b!.branch}0`, worktree: `${b!.worktree}0` }];
    writeFileSync(file, JSON.stringify({ ...during, status: "running", pid: 2 ** 30 }));

    const again = await open("", {});
    const found = (await again.engine.getRun(run.id))!;
    expect(found.status).toBe("failed");
    expect(found.pathWorktrees).toEqual([kept]);
    expect(branches("telemachus/*-path-*")).toBe(kept!.branch);
    expect(await again.engine.runDiff(run.id)).toContain("+B");
    expect(await again.engine.runPathDiff(run.id, "c")).toContain("+C");
    await again.engine.discardRun(run.id);
    expect(branches("telemachus/*")).toBe("");
  });
});

it("a loop gives the paths fresh worktrees of what the Run is by then, whatever lies where they would be", async () => {
  const pick = decides("choice", ["again", "on"]);
  const { engine } = await open(
    flow("a b c d e", [...DIAMOND, "d a [again]", "d e [on]"], {
      a: SHELL,
      b: SHELL,
      c: SHELL,
      d: `${pick}, ${WRITES}`,
    }),
    {
      a: [
        say("A1"),
        // Something of the user's own is where b's next worktree would be, and is left alone.
        sh('git branch "$(git branch --show-current)-path-1" && mkdir ../$(basename "$PWD")-path-4'),
        say("A2"),
      ],
      b: [sh("echo b1 > b.txt"), say("B1"), sh("cat c.txt; echo b2 >> b.txt; pwd"), say("B2")],
      c: [sh("echo c1 > c.txt"), say("C1"), sh("cat b.txt; echo c2 >> c.txt; pwd"), say("C2")],
      d: [submit({ pick: "again" }), submit({ pick: "on" })],
      e: [say("E")],
    },
  );
  const run = await (await engine.startRun("w", {})).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");
  expect(results(run, "b")[1]).toMatch(/^c1\n.*-path-3\n/);
  expect(results(run, "c")[1]).toMatch(/^b1\n.*-path-2\n/);
  expect(readFileSync(inRun(run, "b.txt"), "utf8")).toBe("b1\nb2\n");
  expect(readFileSync(inRun(run, "c.txt"), "utf8")).toBe("c1\nc2\n");
  expect(branches("telemachus/*-path-*")).toBe(`telemachus/run-${run.id}-path-1`);
});

it("no worktree is made before the start of the paths is approved", async () => {
  const yaml = guarded(diamond({ a: WRITES, b: WRITES }), "a b");
  const { engine } = await open(yaml, {
    a: [write("a.txt", "1\n"), say("A1"), write("a.txt", "2\n"), say("A2")],
    b: [read("a.txt"), say("B")],
    c: [say("C")],
    d: [say("D")],
  });
  const { id, done } = await engine.startRun("w", {});
  expect((await done).pathWorktrees).toBeUndefined();
  const rejected = await (await engine.rejectRun(id, "Again")).done;
  expect(rejected.status).toBe("paused");
  expect(branches("telemachus/*")).toBe(`telemachus/run-${id}`);
  const run = await (await engine.approveRun(id)).done;
  expect(run.status).toBe("succeeded");
  expect(results(run, "b")).toEqual(["2\n"]);
});

describe("what a Step does with git in its worktree", () => {
  it("changes no branch but the Run's own, nor the working copy, and all of its work is merged", async () => {
    const before = () => [
      git("rev-parse", "main", "feature"),
      git("status", "--porcelain"),
      git("branch", "--show-current"),
    ];
    const yaml = flow("a b c e d", ["a b", "a c", "a e", "b d", "c d", "e d"], {
      a: SHELL,
      b: SHELL,
      c: SHELL,
      e: SHELL,
      d: WRITES,
    });
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, f: "old\n", b: "b\n" });
    git("branch", "feature");
    const was = before();
    const { engine } = await open(yaml, {
      // The Run's own worktree is on a branch of the user's when the paths start.
      a: [sh("git checkout -q feature && echo a > a.txt"), say("A")],
      // Commits some of its work.
      b: [
        sh("echo 1 > 'b 1' && git add -A && git -c user.name=s -c user.email=s@s commit -qm step && echo 2 > b2"),
        say("B"),
      ],
      c: [sh("git checkout -q --detach HEAD && echo c > c.txt"), say("C")],
      // Leaves a merge half done, with its own conflict in it.
      e: [
        sh(
          [
            "export GIT_AUTHOR_NAME=s GIT_AUTHOR_EMAIL=s@s GIT_COMMITTER_NAME=s GIT_COMMITTER_EMAIL=s@s",
            "git checkout -q -b mine-$$",
            "echo x > e.txt; git add -A; git commit -qm x",
            "git checkout -q -b other-$$ HEAD~1",
            "echo y > e.txt; git add -A; git commit -qm y",
            "git merge mine-$$ || echo 'x and y' > e.txt",
            "git branch -D mine-$$",
          ].join("\n"),
        ),
        say("E"),
      ],
      d: [say("D")],
    });
    const run = await (await engine.startRun("w", {})).done;
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("succeeded");
    expect(before()).toEqual(was);
    const diff = await engine.runDiff(run.id);
    for (const file of ["a.txt", "b 1", "b2", "c.txt", "e.txt"]) expect(diff).toContain(`+++ b/${file}`);
    expect(diff).toContain("+x and y");
    expect(
      git("branch", "--format=%(refname:short)")
        .split("\n")
        .filter((b) => !b.startsWith("other-")),
    ).toEqual(["feature", "main", `telemachus/run-${run.id}`]);
    expect(git("-C", run.worktree!, "status", "--porcelain")).toBe("");
  });

  it("may undo what the Run did before the path started, which is a change like any other", async () => {
    const { engine } = await open(diamond({ a: SHELL, b: SHELL, c: SHELL }), {
      a: [sh("echo a > a.txt"), say("A")],
      b: [sh("git reset -q --hard HEAD~1 && echo b > b.txt"), say("B")],
      c: [sh("echo c > c.txt"), say("C")],
      d: [say("D")],
    });
    const run = await (await engine.startRun("w", {})).done;
    expect(run.status).toBe("succeeded");
    expect(["a.txt", "b.txt", "c.txt"].map((f) => existsSync(inRun(run, f)))).toEqual([false, true, true]);
  });

  it("can't make Telemachus work on the Workspace instead, by removing the worktree's own", async () => {
    const { engine } = await open(diamond({ a: SHELL, b: SHELL }), {
      a: [sh("rm .git; echo a > a.txt"), say("A")],
    });
    const run = await (await engine.startRun("w", {})).done;
    expect(run.status).toBe("failed");
    expect(git("branch", "--show-current")).toBe("main");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("may be a repository of its own, which is in the Run's worktree afterwards", async () => {
    const make =
      "git init -q nested && cd nested && echo n > n && git add n && git -c user.name=s -c user.email=s@s commit -qm n";
    const { engine } = await open(diamond({ b: SHELL }), {
      a: [say("A")],
      b: [sh(make), say("B")],
      c: [say("C")],
      d: [say("D")],
    });
    const run = await (await engine.startRun("w", {})).done;
    expect(run.status).toBe("succeeded");
    expect(readFileSync(inRun(run, "nested/n"), "utf8")).toBe("n\n");
  });
});

it("the user's hooks, signing and merge settings don't get in the way of a merge", async () => {
  const yaml = diamond({ a: WRITES, b: WRITES, c: WRITES });
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, f: "old\n" });
  const hooks = join(ws.dir, ".git/hooks");
  mkdirSync(hooks, { recursive: true });
  const names = ["pre-commit", "commit-msg", "pre-merge-commit", "prepare-commit-msg", "reference-transaction"];
  for (const [key, value] of [
    ["commit.gpgSign", "true"],
    ["gpg.program", "/no/such/gpg"],
    ["merge.ff", "false"],
    ["merge.verifySignatures", "true"],
    ["merge.conflictStyle", "diff3"],
    ["core.quotePath", "true"],
  ])
    git("config", key!, value!);
  const { engine } = await open(yaml, {
    a: [
      () => {
        // Once the Run has its own worktree, which is made as ever.
        for (const name of names) {
          writeFileSync(join(hooks, name), "#!/bin/sh\nexit 1\n");
          chmodSync(join(hooks, name), 0o755);
        }
        return write("a.txt", "A\n")();
      },
      say("A"),
    ],
    b: [write("f", "b\n"), write("é b.txt", "B\n"), say("B")],
    c: [write("f", "c\n"), say("C")],
    d: [read("f"), write("f", "both\n"), say("D")],
  });
  const run = await (await engine.startRun("w", {})).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");
  expect(results(run, "d")[0]).toBe("<<<<<<< b\nb\n=======\nc\n>>>>>>> c\n");
  expect(readFileSync(inRun(run, "é b.txt"), "utf8")).toBe("B\n");
  expect(branches("telemachus/*-path-*")).toBe("");
  const diff = await engine.runDiff(run.id);
  expect(diff).toContain("+both");
  expect(diff).toContain("+++ b/a.txt");
});

it("works for a Workspace that is a folder of a larger repository", async () => {
  const { engine } = await open(
    diamond({ b: SHELL, c: SHELL, a: SHELL }),
    {
      a: [
        sh(
          "mkdir -p 'my ws/.telemachus/worktrees/other' && echo i > i.log && echo x > 'my ws/.telemachus/worktrees/x.log'",
        ),
        say("A"),
      ],
      b: [sh("cat i.log; ls -A 'my ws/.telemachus'; echo b > 'my ws/b.txt'"), say("B")],
      c: [sh("echo c > root.txt"), say("C")],
      d: [say("D")],
    },
    { ".gitignore": "*.log\n" },
    "my ws",
  );
  const run = await (await engine.startRun("w", {})).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");
  expect(results(run, "b")[0]).toMatch(/^i\nworkflows\n\n?Exit/);
  const diff = await engine.runDiff(run.id);
  expect(diff).toContain("my ws/b.txt");
  expect(diff).toContain("root.txt");
  expect(branches("telemachus/*")).toBe(run.branch);
});
