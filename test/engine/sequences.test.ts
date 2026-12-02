import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const SEQUENCE = `
name: Pipeline
inputs:
  - { name: topic, type: string }
steps:
  - id: a
    instruction: Do A.
    model: { name: m-a }
  - id: b
    instruction: Do B.
    model: { name: m-b }
  - id: c
    instruction: Do C.
    reads: [a]
    model: { name: m-c }
transitions:
  - { from: a, to: b }
  - { from: b, to: c }
`;

async function setup(yaml: string, models: Record<string, ScriptedChatModel>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/p.yaml": yaml });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model],
  });
}
const all = (m: ScriptedChatModel, i = 0) => m.calls[i].messages.map((x) => String(x.content)).join("\n---\n");
const order = (events: { type: string }[]) =>
  events.filter((e) => e.type === "step-started").map((e) => (e as unknown as { step: string }).step);

it("runs Steps in Transition order; each Step sees only direct predecessors, declared reads, and only the first gets Run Inputs", async () => {
  const ma = new ScriptedChatModel([new AIMessage("OUT-A")]);
  const mb = new ScriptedChatModel([new AIMessage("OUT-B")]);
  const mc = new ScriptedChatModel([new AIMessage("OUT-C")]);
  const engine = await setup(SEQUENCE, { "m-a": ma, "m-b": mb, "m-c": mc });
  const record = await (await engine.startRun("p", { topic: "tides" })).done;

  expect(record.status).toBe("succeeded");
  expect(order(record.events)).toEqual(["a", "b", "c"]);
  expect(record.outputs).toEqual({ a: "OUT-A", b: "OUT-B", c: "OUT-C" });

  expect(all(ma)).toContain("topic: tides");
  expect(all(ma)).not.toContain("OUT-");
  expect(all(mb)).toContain("OUT-A");
  expect(all(mb)).not.toContain("tides");
  expect(all(mb)).not.toContain("OUT-B");
  expect(all(mc)).toContain("OUT-B");
  expect(all(mc)).toContain("OUT-A");
  expect(all(mc)).not.toContain("tides");
  expect(all(mc)).toContain("Do C.");
});

it("does not hand a Step an earlier Output it did not declare", async () => {
  const yaml = SEQUENCE.replace("    reads: [a]\n", "");
  const ma = new ScriptedChatModel([new AIMessage("OUT-A")]);
  const mb = new ScriptedChatModel([new AIMessage("OUT-B")]);
  const mc = new ScriptedChatModel([new AIMessage("OUT-C")]);
  const engine = await setup(yaml, { "m-a": ma, "m-b": mb, "m-c": mc });
  await (
    await engine.startRun("p", { topic: "x" })
  ).done;
  expect(all(mc)).toContain("OUT-B");
  expect(all(mc)).not.toContain("OUT-A");
});

it("rejects Workflows whose Transitions or reads are inconsistent", async () => {
  const bad = SEQUENCE.replace("reads: [a]", "reads: [zzz]");
  const engine = await setup(bad, {});
  const wf = (await engine.workflows()).find((w) => w.id === "p");
  expect(wf?.valid).toBe(false);
  expect(wf?.problems?.join(" ")).toContain("zzz");
});

it("a model that tries to invoke another Step has no effect on the order", async () => {
  const ma = new ScriptedChatModel([
    new AIMessage({ content: "go to c", tool_calls: [{ name: "c", args: {}, id: "t1" }] }),
    new AIMessage("OUT-A"),
  ]);
  const mb = new ScriptedChatModel([new AIMessage("OUT-B")]);
  const mc = new ScriptedChatModel([new AIMessage("OUT-C")]);
  const engine = await setup(SEQUENCE, { "m-a": ma, "m-b": mb, "m-c": mc });
  const record = await (await engine.startRun("p", { topic: "x" })).done;
  expect(record.status).toBe("succeeded");
  expect(order(record.events)).toEqual(["a", "b", "c"]);
  for (const m of [ma, mb, mc]) expect(m.calls.every((c) => c.tools.length === 0)).toBe(true);
});

it("JSON Outputs are produced as structured output and handed on as JSON", async () => {
  const yaml = `
name: J
steps:
  - id: a
    instruction: Extract.
    model: { name: m-a }
    output:
      type: json
      schema:
        type: object
        properties: { title: { type: string } }
        required: [title]
  - id: b
    instruction: Use it.
    model: { name: m-b }
transitions:
  - { from: a, to: b }
`;
  const ma = new ScriptedChatModel([
    () => new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { title: "Hello" }, id: "t" }] }),
  ]);
  const mb = new ScriptedChatModel([new AIMessage("done")]);
  const engine = await setup(yaml, { "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.status).toBe("succeeded");
  expect(JSON.parse(record.outputs.a)).toEqual({ title: "Hello" });
  expect(all(mb)).toContain('"title"');
  expect(all(mb)).toContain("Hello");
});
