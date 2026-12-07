import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { EngineError, openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const call = (name: string, args: Record<string, unknown>, id = "c1") =>
  new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] });

async function setup(
  stepYaml: string,
  script: ConstructorParameters<typeof ScriptedChatModel>[0],
  findShell?: () => string | undefined,
) {
  ws = createFixtureWorkspace({
    "README.md": "hello\n",
    ".telemachus/workflows/work.yaml": `
name: Work
steps:
  - id: work
    instruction: Do the work.
    model: { name: m }
${stepYaml}`,
  });
  const model = new ScriptedChatModel(script);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
    ...(findShell ? { findShell } : {}),
  });
  const toolResults = (): string[] =>
    model.calls
      .at(-1)!
      .messages.filter((m: BaseMessage): m is ToolMessage => m instanceof ToolMessage)
      .map((m) => String(m.content));
  return { model, engine, toolResults };
}

it("offers the shell tool to a granting Step; commands run in the Run's worktree and return output and exit code", async () => {
  const { model, engine, toolResults } = await setup("    shell: true", [
    call("run_command", { command: "pwd; echo out; echo err >&2; exit 3" }),
    new AIMessage("done"),
  ]);
  const record = await (await engine.startRun("work", {})).done;
  expect(record.status).toBe("succeeded");
  expect(model.calls[0].tools).toEqual(["run_command"]);
  const [result] = toolResults();
  expect(result).toContain(realpathSync(join(ws.dir, record.worktree!)));
  expect(result).toContain("out");
  expect(result).toContain("err");
  expect(result).toMatch(/exit code: 3/i);
  // A command that did not work is recorded as failed, for the Run panel.
  expect(record.events).toContainEqual(expect.objectContaining({ type: "tool-call", failed: true }));
  const event = record.events.find((e) => e.type === "tool-call");
  expect(event).toMatchObject({ tool: "run_command", result });
});

it("offers no shell tool to a Step without the grant, and refuses a call to it", async () => {
  const { model, engine, toolResults } = await setup("", [
    call("run_command", { command: "touch sneaky" }),
    new AIMessage("done"),
  ]);
  const record = await (await engine.startRun("work", {})).done;
  expect(model.calls[0].tools).toEqual([]);
  expect(toolResults()[0]).toMatch(/not available/);
  expect(existsSync(join(ws.dir, record.worktree!, "sneaky"))).toBe(false);
});

it("reports a missing POSIX shell before the Run starts", async () => {
  const { engine } = await setup("    shell: true", [new AIMessage("done")], () => undefined);
  const err = await engine.startRun("work", {}).catch((e) => e);
  expect(err).toBeInstanceOf(EngineError);
  expect(err.code).toBe("missing-shell");
  expect(err.message).toMatch(/POSIX shell[\s\S]*(Git Bash|WSL)/);
  expect(await engine.listRuns()).toEqual([]);
});

it("does not require a shell for Workflows that never grant it", async () => {
  const { engine } = await setup("", [new AIMessage("done")], () => undefined);
  expect((await (await engine.startRun("work", {})).done).status).toBe("succeeded");
});
