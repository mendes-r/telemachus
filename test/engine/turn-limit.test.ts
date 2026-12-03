import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { StepSchema } from "../../src/engine/workflow-schema.js";
import { parseWorkflow } from "../../src/engine/workflows.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

/** A Step with file tools, so a model can keep calling a tool instead of answering. */
const step = (extra = "") => `
name: Looper
steps:
  - id: a
    instruction: Work.
    files: { write: true }
    model: { name: m }
${extra}`;

/** One Turn in which the model calls a tool. */
const callTool = (n: number) =>
  new AIMessage({
    content: "",
    tool_calls: [{ id: `c${n}`, name: "write_file", args: { path: `f${n}.txt`, content: "x" }, type: "tool_call" }],
  });
const callsForever = (n: number) => Array.from({ length: n }, (_, i) => callTool(i));

async function runWith(yaml: string, script: AIMessage[]) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const model = new ScriptedChatModel(script);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  try {
    return { model, record: await (await engine.startRun("w", {})).done };
  } finally {
    await engine.close();
  }
}

describe("a Step's Turn limit", () => {
  it("fails the Run, naming the Step and the limit, when a text Step is still calling tools at its limit", async () => {
    const { model, record } = await runWith(step("    maxTurns: 3\n"), callsForever(10));
    expect(record.status).toBe("failed");
    expect(record.error).toBe('Step "a" used all 3 Turns without producing its Output');
    expect(model.calls).toHaveLength(3);
  });

  it("fails a JSON-output Step that never submits its Output the same way", async () => {
    const yaml = step("    maxTurns: 2\n    output: { type: json, schema: { type: object } }\n");
    const { model, record } = await runWith(yaml, callsForever(10));
    expect(record.status).toBe("failed");
    expect(record.error).toBe('Step "a" used all 2 Turns without producing its Output');
    expect(model.calls).toHaveLength(2);
  });

  it("defaults to 25 Turns", async () => {
    const { model, record } = await runWith(step(), callsForever(40));
    expect(record.status).toBe("failed");
    expect(record.error).toContain("used all 25 Turns");
    expect(model.calls).toHaveLength(25);
  });

  it("lets a Step finish on its last Turn", async () => {
    const { model, record } = await runWith(step("    maxTurns: 2\n"), [callTool(0), new AIMessage("All done.")]);
    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(record.outputs.a).toBe("All done.");
    expect(model.calls).toHaveLength(2);
  });

  it("lets a Step with a limit of one answer without tools", async () => {
    const { record } = await runWith(step("    maxTurns: 1\n"), [new AIMessage("Straight away.")]);
    expect(record.status).toBe("succeeded");
    expect(record.outputs.a).toBe("Straight away.");
  });
});

describe("the maxTurns setting in a Workflow file", () => {
  const parse = (extra: string) => parseWorkflow("w", step(extra));

  it("is a whole number of at least 1", () => {
    expect(parse("    maxTurns: 40\n").workflow?.steps[0].maxTurns).toBe(40);
    for (const bad of ["0", "-3", "2.5", '"many"']) {
      const entry = parse(`    maxTurns: ${bad}\n`);
      expect(entry.valid, bad).toBe(false);
      expect(entry.problems?.join(";"), bad).toContain("maxTurns");
    }
  });

  it("defaults to 25 when absent", () => {
    expect(parse("").workflow?.steps[0].maxTurns).toBe(25);
    expect(StepSchema.shape.maxTurns.parse(undefined)).toBe(25);
  });
});
