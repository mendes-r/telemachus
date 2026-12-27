/** Git repositories inside a Run's worktree, which git keeps no files of and which bring a configuration of their own. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type RunRecord } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { flow } from "../support/flow.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace | undefined;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  ws?.cleanup();
  ws = engine = undefined;
});

const say = (text: string) => new AIMessage(text);
const sh = (command: string) =>
  new AIMessage({ content: "", tool_calls: [{ name: "run_command", args: { command }, id: "t" }] });
const git = (...args: string[]) => execFileSync("git", args, { cwd: ws!.dir, encoding: "utf8", stdio: "pipe" }).trim();
const COMMIT = "git -c user.name=s -c user.email=s@s commit -qm n";

async function open(yaml: string, scripts: Record<string, ScriptItem[]>, files: Record<string, string> = {}) {
  ws ??= createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, ...files });
  const models = Object.fromEntries(Object.entries(scripts).map(([id, s]) => [`m-${id}`, new ScriptedChatModel(s)]));
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model]!,
  });
  return engine;
}
const results = (run: RunRecord, step: string) =>
  run.events.flatMap((e) => (e.type === "tool-call" && e.step === step ? [e.result] : []));

const SHELL = "shell: true";
const BOTH = "files: { write: true }, shell: true";
const DIAMOND = ["a b", "a c", "b d", "c d"];

describe("what a nested repository configures", () => {
  it("is not run by Telemachus's git, whatever the Workspace says of submodules", async () => {
    ws = createFixtureWorkspace({
      ".telemachus/workflows/w.yaml": flow("a b c d", DIAMOND, { a: SHELL, b: SHELL, c: SHELL, d: BOTH }),
    });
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
    const opened = await open("", {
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
