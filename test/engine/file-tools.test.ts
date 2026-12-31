import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { flow } from "../support/flow.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const workflow = (filesYaml: string) => `
name: Work
steps:
  - id: work
    instruction: Do the work.
    model: { name: m }
${filesYaml}`;

const call = (name: string, args: Record<string, unknown>, id = "c1") =>
  new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] });

/** Runs a one-Step Workflow whose model replays `script`; returns what the model saw and the finished Run. */
async function runWith(
  filesYaml: string,
  script: ConstructorParameters<typeof ScriptedChatModel>[0],
  files: Record<string, string> = {},
  prepare?: (dir: string) => void,
) {
  ws = createFixtureWorkspace({
    "README.md": "hello\n",
    "src/app.ts": "export const a = 1;\n",
    "docs/notes.md": "secret plans\n",
    ".telemachus/workflows/work.yaml": workflow(filesYaml),
    ...files,
  });
  prepare?.(ws.dir);
  const model = new ScriptedChatModel(script);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  const record = await (await engine.startRun("work", {})).done;
  const toolResults = (): string[] =>
    model.calls
      .at(-1)!
      .messages.filter((m: BaseMessage): m is ToolMessage => m instanceof ToolMessage)
      .map((m) => String(m.content));
  return { model, record, engine, toolResults };
}

it("offers read and search only when a Step has file access without a write grant, and serves reads from the Run's worktree", async () => {
  const { model, record, toolResults } = await runWith("    files: {}", [
    call("read_file", { path: "README.md" }),
    new AIMessage("done"),
  ]);
  expect(record.status).toBe("succeeded");
  expect(model.calls[0].tools.sort()).toEqual(["read_file", "search"]);
  expect(toolResults()).toEqual(["hello\n"]);
  expect(record.outputs).toEqual({ work: "done" });
});

it("offers no file tools to a Step that declares no file access", async () => {
  const { model } = await runWith("", [new AIMessage("done")]);
  expect(model.calls[0].tools).toEqual([]);
});

it("write and edit are offered only with an explicit write grant, and land in the Run's worktree only", async () => {
  const { model, record, toolResults } = await runWith("    files: { write: true }", [
    call("write_file", { path: "out/new.txt", content: "made\n" }, "c1"),
    call("edit_file", { path: "src/app.ts", old_string: "= 1", new_string: "= 2" }, "c2"),
    new AIMessage("done"),
  ]);
  expect(model.calls[0].tools.sort()).toEqual(["edit_file", "read_file", "search", "write_file"]);
  expect(toolResults()).toHaveLength(2);
  expect(readFileSync(join(ws.dir, record.worktree!, "out/new.txt"), "utf8")).toBe("made\n");
  expect(readFileSync(join(ws.dir, record.worktree!, "src/app.ts"), "utf8")).toBe("export const a = 2;\n");
  expect(readFileSync(join(ws.dir, "src/app.ts"), "utf8")).toBe("export const a = 1;\n");
});

it("refuses paths outside the Step's patterns or the worktree, and tells the model", async () => {
  const { record, toolResults } = await runWith("    files: { write: true, paths: ['src/**'] }", [
    call("read_file", { path: "docs/notes.md" }, "c1"),
    call("write_file", { path: "../escaped.txt", content: "x" }, "c2"),
    call("read_file", { path: "/etc/hosts" }, "c3"),
    call("write_file", { path: "src/ok.ts", content: "ok" }, "c4"),
    new AIMessage("done"),
  ]);
  const results = toolResults();
  expect(results[0]).toMatch(/^Refused:.*docs\/notes\.md.*src\/\*\*/);
  expect(results[1]).toMatch(/^Refused:/);
  expect(results[2]).toMatch(/^Refused:/);
  expect(results[3]).not.toMatch(/^Refused/);
  expect(record.status).toBe("succeeded");
});

it("search only reports files the Step may read", async () => {
  const { toolResults } = await runWith("    files: { paths: ['src/**'] }", [
    call("search", { pattern: "e" }),
    new AIMessage("done"),
  ]);
  const [result] = toolResults();
  expect(result).toContain("src/app.ts");
  expect(result).not.toContain("docs/notes.md");
  expect(result).not.toContain("README.md");
});

it("refuses to follow a symlink out of the worktree", async () => {
  const outside = mkdtempSync(join(tmpdir(), "telemachus-outside-"));
  writeFileSync(join(outside, "secret.txt"), "outside\n");
  const { toolResults } = await runWith(
    "    files: { write: true }",
    [
      call("read_file", { path: "link/secret.txt" }, "c1"),
      call("write_file", { path: "link/new.txt", content: "x" }, "c2"),
      new AIMessage("done"),
    ],
    {},
    (dir) => {
      symlinkSync(outside, join(dir, "link"));
      execFileSync("git", ["add", "-A"], { cwd: dir });
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "link"], { cwd: dir });
    },
  );
  expect(toolResults()).toEqual([expect.stringMatching(/^Refused:/), expect.stringMatching(/^Refused:/)]);
  expect(existsSync(join(outside, "new.txt"))).toBe(false);
});

it("refuses to write through a symlink whose target is not there yet, which would make a file outside", async () => {
  const outside = join(mkdtempSync(join(tmpdir(), "telemachus-outside-")), "made");
  const { toolResults } = await runWith(
    "    files: { write: true }",
    [call("write_file", { path: "link", content: "escaped" }), new AIMessage("done")],
    {},
    (dir) => {
      symlinkSync(outside, join(dir, "link"));
      for (const args of [
        ["add", "link"],
        ["commit", "-q", "-m", "link"],
      ])
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
    },
  );

  expect(toolResults()).toEqual([expect.stringMatching(/^Refused: /)]);
  expect(existsSync(outside)).toBe(false);
});

describe("git's own files", () => {
  const REPOSITORY = [
    "git init -q nested && cd nested && echo n > n && git add n",
    "git -c user.name=t -c user.email=t@t commit -qm n && cd ..",
    "ln -s nested/.git config-folder && ln -s nested/.git/config config-file && ln -s .git own",
  ].join(" && ");

  it("are refused at any depth, as a file or a folder, in any letter case and through links", async () => {
    const paths = [
      ".git",
      ".git/config",
      ".GIT/config",
      "nested/.git/config",
      "nested/.Git/config",
      "nested/.git",
      "new/deep/.git",
      "new/.gIT/hooks/pre-commit",
      "new/.g\u200cit/config",
      "new/.git./config",
      "new/GIT~1/config",
      "config-folder/config",
      "config-folder/hooks/new",
      "config-file",
      "own",
    ];
    // A Step that has the shell makes what one with file tools alone then tries to reach.
    ws = createFixtureWorkspace({
      ".telemachus/workflows/work.yaml": flow("a b", ["a b"], {
        a: "shell: true",
        b: "files: { write: true }",
      }).replace("name: W", "name: W\nmaxTurns: unlimited"),
    });
    const models: Record<string, ScriptedChatModel> = {
      "m-a": new ScriptedChatModel([call("run_command", { command: REPOSITORY }), new AIMessage("made")]),
      "m-b": new ScriptedChatModel([
        ...paths.map((path, i) => call("write_file", { path, content: "[core]\n" }, `w${i}`)),
        ...paths.map((path, i) => call("read_file", { path }, `r${i}`)),
        call("edit_file", { path: "nested/.git/config", old_string: "[core]", new_string: "[x]" }),
        call("write_file", { path: "nested/.gitignore", content: "x\n" }),
        new AIMessage("done"),
      ]),
    };
    const engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: (spec) => models[spec.model]!,
    });
    const record = await (await engine.startRun("work", {})).done;
    const results = record.events.flatMap((e) => (e.type === "tool-call" && e.step === "b" ? [e.result] : []));
    expect(results.slice(0, -1).filter((r) => !r.startsWith("Refused:"))).toEqual([]);
    expect(results).toHaveLength(2 * paths.length + 2);
    // Only what is named so: other files that begin with it are the user's.
    expect(results.at(-1)).toBe("Wrote nested/.gitignore");
    expect(existsSync(join(ws.dir, record.worktree!, "new"))).toBe(false);
    await engine.close();
  });
});
