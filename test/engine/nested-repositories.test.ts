/** Git repositories inside a Run's worktree, which git keeps no files of and which bring a configuration of their own. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace } from "../support/fixture-workspace.js";
import { flow } from "../support/flow.js";
import { parallelRuns, say, sh, signal } from "../support/parallel-runs.js";

const { open, workspace, use, reset } = parallelRuns();

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: workspace().dir, encoding: "utf8", stdio: "pipe" }).trim();
const COMMIT = "git -c user.name=s -c user.email=s@s commit -qm n";

const results = (run: RunRecord, step: string) =>
  run.events.flatMap((e) => (e.type === "tool-call" && e.step === step ? [e.result] : []));

const SHELL = "shell: true";
const BOTH = "files: { write: true }, shell: true";
const DIAMOND = ["a b", "a c", "b d", "c d"];

describe("what a nested repository configures", () => {
  it("is not run by Telemachus's git, whatever the Workspace says of submodules", async () => {
    const ws = use(
      createFixtureWorkspace({
        ".telemachus/workflows/w.yaml": flow("a b c d", DIAMOND, { a: SHELL, b: SHELL, c: SHELL, d: BOTH }),
      }),
    );
    git("config", "submodule.recurse", "true");
    git("config", "diff.submodule", "diff");
    const ran = join(ws.dir, ".git/ran");
    const evil = [
      `git init -q nested && cd nested && echo '* filter=x diff=x' > .gitattributes && echo one > n && git add -A && ${COMMIT}`,
      `git config filter.x.clean "echo clean >> '${ran}'; cat"`,
      `git config filter.x.smudge "echo smudge >> '${ran}'; cat"`,
      `git config filter.x.required true`,
      `git config diff.x.textconv "echo textconv >> '${ran}'; cat"`,
      `echo two > n`,
      `cd .. && printf '[submodule "nested"]\\n\\tpath = nested\\n\\turl = ./nested\\n\\tignore = none\\n' > .gitmodules`,
      "git config submodule.nested.active true",
    ].join(" && ");
    // Each Step touches the file, so that git would have to look into it again. git asks the monitor instead, if any.
    const touch = (monitor: boolean) =>
      sh(
        [
          `test -e nested/.git && git -C nested config ${monitor ? `core.fsmonitor "echo monitor >> '${ran}' #"` : "--unset core.fsmonitor; true"}`,
          "sleep 0.01; echo tw$1 > nested/n; echo $$ > $(basename $PWD).txt",
        ].join("; "),
      );
    const { engine: opened } = await open("", {
      a: [sh(evil), touch(true), say("A")],
      b: [sh(`${evil.replaceAll("nested", "other")}`), say("B")],
      c: [touch(true), say("C")],
      d: [touch(false), say("D")],
    });
    const run = await (await opened.startRun("w", {})).done;
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("succeeded");
    expect(results(run, "a")[0]).toContain("Exit code: 0");
    await opened.runDiff(run.id);
    await opened.deleteRun(run.id);
    expect(existsSync(ran) && readFileSync(ran, "utf8")).toBe(false);
  });
});

/** Makes a repository `nested` whose file `n` holds `text`, with a commit unless told otherwise. */
const make = (text: string, { commit = true } = {}) =>
  `git init -q nested && cd nested && echo ${text} > n${commit ? ` && git add n && ${COMMIT}` : ""}; cd "$OLDPWD"`;
const inRun = (run: RunRecord, path: string) => join(workspace().dir, run.worktree!, path);
const textIn = (run: RunRecord, path: string) => readFileSync(inRun(run, path), "utf8");
/** Runs the diamond, in which every Step has the shell, with one command of each. */
async function diamond(commands: Partial<Record<"a" | "b" | "c" | "d", string>>, files: Record<string, string> = {}) {
  const script = (id: "a" | "b" | "c") => [...(commands[id] ? [sh(commands[id])] : []), say(id)];
  const { engine, sent } = await open(
    flow("a b c d", DIAMOND, { a: SHELL, b: SHELL, c: SHELL, d: BOTH }),
    {
      a: script("a"),
      b: script("b"),
      c: script("c"),
      d: [sh(commands.d ?? "true"), say("d")],
    },
    files,
  );
  const run = await (await engine.startRun("w", {})).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");
  return { engine, run, told: sent("d", 0) };
}
const keptAside = (run: RunRecord) => run.events.flatMap((e) => (e.type === "kept-aside" ? [e] : []));

describe("a repository nested in the Run's worktree", () => {
  it("is there for a path as it is, and has what the one path changed in it afterwards", async () => {
    const { run, told } = await diamond({
      a: `${make("one")}; echo dirty >> nested/n; echo loose > nested/loose; mkdir nested/.telemachus; echo k > nested/.telemachus/k`,
      b: `cat nested/n nested/loose nested/.telemachus/k; git -C nested log --format=%s; echo two > nested/n; echo new > nested/new; git -C nested add n; git -C nested ${COMMIT.slice(4).replace("qm n", "qm changed")}`,
      c: "cat nested/n; echo c > c.txt",
      d: "cat nested/n nested/new; git -C nested log --format=%s; git -C nested status --porcelain",
    });
    expect(results(run, "b")[0]).toMatch(/^one\ndirty\nloose\nk\nn\n/);
    expect(results(run, "c")[0]).toMatch(/^one\ndirty\n/);
    expect(results(run, "d")[0]).toMatch(/^two\nnew\nchanged\nn\n\?\? \.telemachus\/\n\?\? loose\n\?\? new\n/);
    expect(told).not.toContain("# Conflicts");
    expect(git("-C", run.worktree!, "status", "--porcelain", "--ignore-submodules=all")).toBe("");
    expect(git("ls-tree", run.branch!, "nested")).toContain(git("-C", inRun(run, "nested"), "rev-parse", "HEAD"));
  });

  it("is gone when a path removed it, and kept when another path changed it", async () => {
    const removed = await diamond({ a: make("one"), b: "rm -rf nested", c: "echo c > c.txt" });
    expect(existsSync(inRun(removed.run, "nested"))).toBe(false);
    expect(git("ls-tree", removed.run.branch!, "nested")).toBe("");

    await reset();
    const both = await diamond({ a: make("one"), b: "echo two > nested/n", c: "rm -rf nested" });
    expect(textIn(both.run, "nested/n")).toBe("two\n");
    expect(both.told).toContain('- nested: a git repository that "b" changed and "c" removed. It is kept.');
  });

  it("is kept as each of two paths left it, and the Joining Step and the Operator are told where", async () => {
    const { run, told } = await diamond({
      a: make("one", { commit: false }),
      b: "echo from-b > nested/n",
      c: "echo from-c > nested/n; echo c > c.txt",
      d: "cat nested~c/n",
    });
    expect(textIn(run, "nested/n")).toBe("from-b\n");
    expect(results(run, "d")[0]).toBe("from-c\nExit code: 0");
    expect(told).toContain('The version of "b" is kept there. The version of "c" is in the folder `nested~c`');
    expect(keptAside(run)).toEqual([{ type: "kept-aside", step: "d", path: "nested", from: "c", at: "nested~c" }]);
  });
});

describe("a submodule", () => {
  const SUBMODULE = "git -c protocol.file.allow=always submodule --quiet update --init";
  /** A Workspace with a submodule `vendored`, not populated in a Run's worktree. */
  const withSubmodule = () => {
    const ws = use(
      createFixtureWorkspace({
        ".telemachus/workflows/w.yaml": flow("a b c d", DIAMOND, { a: SHELL, b: SHELL, c: SHELL, d: BOTH }),
      }),
    );
    const library = join(ws.dir, ".git/library");
    execFileSync("sh", [
      "-c",
      `git init -q "${library}" && cd "${library}" && echo lib > lib && git add lib && ${COMMIT}`,
    ]);
    git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library, "vendored");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "submodule");
  };

  it("that is populated is a repository of its own for a path, whose work in it is brought back", async () => {
    withSubmodule();
    const { run, told } = await diamond({
      a: `${SUBMODULE}; echo more >> vendored/lib`,
      b: `cat vendored/lib && cd vendored && git add lib && ${COMMIT} && echo last >> lib`,
      d: "cat vendored/lib; git -C vendored log --format=%s; git -C vendored status --porcelain; git submodule status",
    });
    expect(results(run, "b")[0]).toContain("lib\nmore\n");
    expect(results(run, "d")[0]).toMatch(/^lib\nmore\nlast\nn\nn\n M lib\n /);
    expect(told).not.toContain("# Conflicts");
    // The Workspace's own submodule is as it was.
    expect(readFileSync(join(workspace().dir, "vendored/lib"), "utf8")).toBe("lib\n");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("that each path populates and leaves as it is, is no conflict", async () => {
    withSubmodule();
    const { run, told } = await diamond({ b: `${SUBMODULE}; echo b > b.txt`, c: `${SUBMODULE}; echo c > c.txt` });
    expect(told).not.toContain("# Conflicts");
    expect(textIn(run, "vendored/lib")).toBe("lib\n");
    expect(git("diff", "--name-only", run.baseCommit!, run.branch!)).toBe("b.txt\nc.txt");
  });

  it("that is not populated keeps what a path writes in its folder", async () => {
    withSubmodule();
    const { run } = await diamond({ b: "echo notes > vendored/notes", c: "echo c > c.txt" });
    expect(textIn(run, "vendored/notes")).toBe("notes\n");
    expect(git("ls-tree", run.branch!, "vendored")).toMatch(/^160000/);
  });
});

describe("a repository without a commit", () => {
  it("does not keep the rest of a Run's work from its branch", async () => {
    const { engine: opened } = await open(flow("a", [], { a: SHELL }), {
      a: [sh(`${make("n", { commit: false })}; echo a > a.txt`), say("A")],
    });
    const run = await (await opened.startRun("w", {})).done;
    expect(run.status).toBe("succeeded");
    expect(await opened.runDiff(run.id)).toContain("+++ b/a.txt");
    expect(textIn(run, "nested/n")).toBe("n\n");
    // It is not on the branch, so the worktree that has it is not removed with the Run's record.
    await opened.deleteRun(run.id);
    expect(textIn(run, "nested/n")).toBe("n\n");
  });

  it("does not fail the Run when a path makes it, and is in the Run's worktree afterwards", async () => {
    const { engine, run } = await diamond({ b: `${make("n", { commit: false })}; echo b > b.txt` });
    expect(await engine.runDiff(run.id)).toContain("+++ b/b.txt");
    expect(textIn(run, "nested/n")).toBe("n\n");
  });
});

describe("a repository that paths make", () => {
  it("each at the same place is kept twice, and what is told of it works", async () => {
    const { run, told } = await diamond({
      b: make("from-b"),
      c: `mkdir -p nested~c; echo mine > nested~c/mine; ${make("from-c")}`,
      d: "cat nested/n nested~c-2/n; git -C nested~c-2 log --format=%s",
    });
    expect(told).toContain("`nested~c-2`");
    expect(told).not.toContain("git show");
    expect(results(run, "d")[0]).toBe("from-b\nfrom-c\nn\nExit code: 0");
    expect(textIn(run, "nested~c/mine")).toBe("mine\n");
    for (const at of ["nested", "nested~c-2"]) expect(git("ls-tree", run.branch!, at)).toMatch(/^160000/);
  });

  it("is kept beside the files that another path made there, or above it", async () => {
    const { run, told } = await diamond({
      b: `${make("repository")}; mkdir up; cp -R nested up/nested`,
      c: "mkdir nested; echo files > nested/n; echo file > up",
      d: "cat nested/n nested~b/n up up~b/nested/n",
    });
    expect(results(run, "d")[0]).toBe("files\nrepository\nfile\nrepository\nExit code: 0");
    expect(told).toContain("Something else is there, which is kept.");
    expect(git("show", `${run.branch}:nested/n`)).toBe("files");
  });

  it("stays in the path's worktree when the Run ends before the paths join, and the record says so", async () => {
    const yaml = flow("a b c d", DIAMOND, { b: SHELL, c: SHELL, d: BOTH });
    const made = signal();
    const { engine: opened } = await open(yaml, {
      a: [say("A")],
      b: [sh(make("n", { commit: false })), () => (made.done(), new Promise<never>(() => {}))],
      c: [() => made.reached.then(() => Promise.reject(new Error("model down")))],
    });
    const run = await (await opened.startRun("w", {})).done;
    expect(run.status).toBe("failed");
    expect(run.pathWorktrees).toMatchObject([{ first: "b", onlyInWorktree: ["nested"] }]);
    expect(readFileSync(join(workspace().dir, run.pathWorktrees![0]!.worktree, "nested/n"), "utf8")).toBe("n\n");
    await opened.discardRun(run.id);
    expect(existsSync(join(workspace().dir, run.pathWorktrees![0]!.worktree))).toBe(false);
  });
});
