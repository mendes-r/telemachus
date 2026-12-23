import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { EngineError, openEngine, type RunEvent } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const WORKFLOW = `
name: Summarise
inputs:
  - { name: topic, type: string }
  - { name: words, type: number }
  - { name: formal, type: boolean, required: false }
steps:
  - id: write
    instruction: Write a short summary.
    model: { name: test-model }
`;

function setup(
  files: Record<string, string> = {},
  env: Record<string, string> = { ANTHROPIC_API_KEY: "sk-secret-123" },
) {
  ws = createFixtureWorkspace({
    "AGENTS.md": "Always be concise.",
    ".telemachus/workflows/summarise.yaml": WORKFLOW,
    ...files,
  });
  const model = new ScriptedChatModel([new AIMessage("The summary.")]);
  const specs: unknown[] = [];
  const engine = openEngine({
    workspaceDir: ws.dir,
    env,
    chatModelFactory: (spec) => {
      specs.push(spec);
      return model;
    },
  });
  return { model, specs, engine };
}

const text = (m: unknown) => String((m as { content: unknown }).content);

it("runs a one-Step Workflow: Step sees Workspace Context and Run Inputs, Output is stored", async () => {
  const { model, specs, engine: p } = setup();
  const engine = await p;
  const run = await engine.startRun("summarise", { topic: "tides", words: 50 });
  const record = await run.done;

  expect(record.status).toBe("succeeded");
  expect(record.outputs).toEqual({ write: "The summary." });
  expect(specs).toEqual([{ provider: "anthropic", model: "test-model" }]);

  const sent = model.calls[0].messages;
  expect(sent[0]).toBeInstanceOf(SystemMessage);
  expect(text(sent[0])).toContain("Always be concise.");
  expect(text(sent[0])).toContain("Write a short summary.");
  expect(
    text(sent[0]).endsWith(
      "No Operator is available during this Step. Don't ask questions: decide, and state your assumptions in your Output.",
    ),
  ).toBe(true);
  expect(sent[1]).toBeInstanceOf(HumanMessage);
  expect(text(sent[1])).toContain("topic: tides");
  expect(text(sent[1])).toContain("words: 50");
});

it("emits live events: step start, model activity, Output, finish; late subscribers get a replay", async () => {
  const { engine: p } = setup();
  const engine = await p;
  const live: RunEvent[] = [];
  const run = await engine.startRun("summarise", { topic: "t", words: 1 });
  await engine.subscribe(run.id, (e) => live.push(e));
  const record = await run.done;

  expect(live.map((e) => e.type)).toEqual([
    "run-started",
    "step-started",
    "turn",
    "activity",
    "turn-ended",
    "step-output",
    "step-measured",
    "run-finished",
  ]);
  expect(live.find((e) => e.type === "activity")).toMatchObject({ step: "write", text: "The summary." });
  expect(record.events).toEqual(live);
  // The events that say where its time went say when they happened, in order.
  const times = record.events.flatMap((e) => ("at" in e && e.at ? [e.at] : []));
  expect(times).toHaveLength(6);
  expect(times).toEqual([...times].sort());
  expect(times[0]! >= record.startedAt).toBe(true);

  const replay: RunEvent[] = [];
  await engine.subscribe(run.id, (e) => replay.push(e));
  expect(replay).toEqual(live);
});

it("a subscriber that joins after a Run's last Step is measured, before run-finished is announced, still gets run-finished", async () => {
  const { model, engine: p } = setup();
  const engine = await p;
  // The window is real work (stopping MCP servers, committing the Run's branch), so poll until a Run is inside it.
  let joinedInTheWindow = false;
  for (let attempt = 0; attempt < 5 && !joinedInTheWindow; attempt++) {
    model.script.push(new AIMessage("The summary."));
    const { id, done } = await engine.startRun("summarise", { topic: "t", words: 1 });
    for (;;) {
      const { events } = (await engine.getRun(id))!;
      const ended = events.some((e) => e.type === "run-finished");
      if (ended || events.some((e) => e.type === "step-measured")) {
        joinedInTheWindow = !ended;
        break;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    const seen: RunEvent[] = [];
    await engine.subscribe(id, (e) => seen.push(e));
    await done;
    expect(seen.at(-1), `attempt ${attempt}`).toMatchObject({ type: "run-finished", status: "succeeded" });
  }
  expect(joinedInTheWindow, "never observed a Run between its last measurement and run-finished").toBe(true);
});

it("enforces Run Input types and required-ness before the Run starts", async () => {
  const { model, engine: p } = setup();
  const engine = await p;
  const err = await engine.startRun("summarise", { topic: 5, words: "many", extra: 1 }).catch((e) => e);
  expect(err).toBeInstanceOf(EngineError);
  expect(err.code).toBe("invalid-inputs");
  expect(err.problems).toEqual(
    expect.arrayContaining([
      expect.stringContaining("topic"),
      expect.stringContaining("words"),
      expect.stringContaining("extra"),
    ]),
  );
  const missing = await engine.startRun("summarise", { topic: "x" }).catch((e) => e);
  expect(missing.problems).toEqual([expect.stringContaining("words")]);
  expect(model.calls).toHaveLength(0);
  expect(await engine.listRuns()).toEqual([]);
  // optional input may be omitted
  const ok = await engine.startRun("summarise", { topic: "x", words: 2 });
  await ok.done;
});

it("refuses to start with a clear message when the provider key is missing", async () => {
  const { model, engine: p } = setup({}, {});
  const engine = await p;
  const err = await engine.startRun("summarise", { topic: "x", words: 1 }).catch((e) => e);
  expect(err).toBeInstanceOf(EngineError);
  expect(err.code).toBe("model-profile-unusable");
  expect(err.message).toContain("ANTHROPIC_API_KEY");
  expect(err.message).toContain('Model Profile "Anthropic · ');
  expect(model.calls).toHaveLength(0);
  expect(await engine.listRuns()).toEqual([]);
});

it("does not require a key for Ollama", async () => {
  const { engine: p } = setup(
    {
      ".telemachus/workflows/local.yaml": WORKFLOW.replace(
        "{ name: test-model }",
        "{ provider: ollama, name: llama3 }",
      ),
    },
    {},
  );
  const engine = await p;
  const run = await engine.startRun("local", { topic: "x", words: 1 });
  expect((await run.done).status).toBe("succeeded");
});

it("rejects unknown and invalid Workflows", async () => {
  const { engine: p } = setup({ ".telemachus/workflows/bad.yaml": "name: x\nsteps: []\n" });
  const engine = await p;
  expect((await engine.startRun("nope", {}).catch((e) => e)).code).toBe("unknown-workflow");
  expect((await engine.startRun("bad", {}).catch((e) => e)).code).toBe("invalid-workflow");
});

it("records a failed Run when the model throws", async () => {
  const { model, engine: p } = setup();
  const engine = await p;
  model.script.length = 0; // exhausted: the model throws
  const record = await (await engine.startRun("summarise", { topic: "x", words: 1 })).done;
  expect(record.status).toBe("failed");
  expect(record.error).toContain("script exhausted");
  expect(record.events.at(-1)).toMatchObject({ type: "run-finished", status: "failed" });
});

it("persists Runs under a git-ignored .telemachus/runs and lists history with status and Inputs", async () => {
  const { engine: p } = setup();
  const engine = await p;
  const run = await engine.startRun("summarise", { topic: "tides", words: 50 });
  await run.done;

  // A fresh engine (as after a restart) sees the past Run.
  const again = await openEngine({ workspaceDir: ws.dir, env: {}, chatModelFactory: () => new ScriptedChatModel([]) });
  const history = await again.listRuns();
  expect(history).toEqual([
    expect.objectContaining({
      id: run.id,
      workflowId: "summarise",
      status: "succeeded",
      inputs: { topic: "tides", words: 50 },
    }),
  ]);
  const full = await again.getRun(run.id);
  expect(full?.outputs).toEqual({ write: "The summary." });
  expect(full?.events.map((e) => e.type)).toContain("step-output");

  const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: ws.dir }).toString();
  expect(status).not.toContain(".telemachus/runs");
});

it("never writes secrets under .telemachus", async () => {
  const { engine: p } = setup();
  const engine = await p;
  await (
    await engine.startRun("summarise", { topic: "x", words: 1 })
  ).done;
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const files = walk(join(ws.dir, ".telemachus"));
  expect(files.some((f) => f.includes("runs"))).toBe(true);
  for (const f of files) expect(readFileSync(f, "utf8")).not.toContain("sk-secret-123");
  expect(existsSync(join(ws.dir, ".telemachus", "runs"))).toBe(true);
});
