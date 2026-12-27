import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { join } from "node:path";
import { afterEach } from "vitest";
import { makeWritable } from "../../src/engine/confinement.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import type { FakeHost } from "./fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "./fixture-workspace.js";
import { ScriptedChatModel, type ScriptItem } from "./scripted-chat-model.js";

export const say = (text: string) => new AIMessage(text);
export const call = (name: string, args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name, args, id: "t" }] });
export const write = (path: string, content: string) => call("write_file", { path, content });
export const sh = (command: string) => call("run_command", { command });
export const submit = (args: Record<string, unknown>) => call("extract", args);

/** Something a scripted model waits for. */
export function signal() {
  let done!: () => void;
  const reached = new Promise<void>((resolve) => (done = resolve));
  return { reached, done: () => done() };
}

/** The Workflow with an approval Guard on each of these Transitions, such as "b d". */
export const guarded = (yaml: string, ...transitions: string[]) =>
  transitions.reduce((y, t) => {
    const [from, to] = t.split(" ");
    return y.replace(`from: ${from}, to: ${to}`, `$&, guard: { type: operator-approval }`);
  }, yaml);

/** What the Runs of a test file work in: a Workspace and an engine for each test, gone after it. */
export function parallelRuns() {
  let ws: FixtureWorkspace | undefined;
  let engine: Engine | undefined;
  /** Closes the engine and removes the Workspace: the next `open` begins anew. */
  const reset = async () => {
    await engine?.idle();
    await engine?.close();
    engine = undefined;
    // A Step may have made folders read-only.
    if (ws) await makeWritable(ws.dir);
    ws?.cleanup();
    ws = undefined;
  };
  afterEach(reset);

  return {
    reset,
    /** The test's Workspace, once there is one. */
    workspace: () => ws!,
    /** Takes a Workspace the test made itself, for `open` to open. */
    use: (made: FixtureWorkspace) => (ws = made),
    /**
     * Opens the engine on a Workspace of `files`, or on the same one again: as after a restart. The Model of a Step is
     * `m-<step>`. `folder` is the Workspace's folder in the repository.
     */
    async open(
      yaml: string,
      scripts: Record<string, ScriptItem[]>,
      files: Record<string, string> = {},
      { folder = "", claudeCode }: { folder?: string; claudeCode?: FakeHost } = {},
    ) {
      await engine?.close();
      ws ??= createFixtureWorkspace({ [join(folder, ".telemachus/workflows/w.yaml")]: yaml, ...files });
      const models = Object.fromEntries(
        Object.entries(scripts).map(([id, s]) => [`m-${id}`, new ScriptedChatModel(s)]),
      );
      engine = await openEngine({
        workspaceDir: join(ws.dir, folder),
        env: { ANTHROPIC_API_KEY: "k" },
        chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
        ...(claudeCode ? { hosts: { "claude-code": claudeCode } } : {}),
      });
      return {
        engine,
        /** Everything the model of a Step was sent in one of its calls. */
        sent: (step: string, n: number) =>
          models[`m-${step}`]!.calls[n]!.messages.map((x) => String(x.content)).join("\n"),
      };
    },
  };
}
