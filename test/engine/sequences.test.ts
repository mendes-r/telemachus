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

it("runs Steps in Transition order; each Step sees only the Steps with a Transition into it, and only the first gets Run Inputs", async () => {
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
  expect(all(mc)).not.toContain("OUT-A");
  expect(all(mc)).not.toContain("tides");
  expect(all(mc)).toContain("Do C.");
});

it("hands a Step the latest Output of every Step with a Transition into it that has run", async () => {
  const yaml = `
name: Loop
steps:
  - { id: gather, instruction: Gather., model: { name: m-a } }
  - { id: draft, instruction: Draft., model: { name: m-b } }
  - id: review
    instruction: Review.
    model: { name: m-c }
    output: { type: json, schema: { type: object, properties: { next: { type: string } }, required: [next] } }
  - { id: done, instruction: Finish., model: { name: m-d } }
transitions:
  - { from: gather, to: draft }
  - { from: draft, to: review }
  - { from: review, to: draft }
  - { from: review, to: done }
`;
  const next = (to: string) =>
    new AIMessage({ content: "", tool_calls: [{ name: "extract", args: { next: to }, id: to }] });
  const ma = new ScriptedChatModel([new AIMessage("FOUND")]);
  const mb = new ScriptedChatModel([new AIMessage("DRAFT-1"), new AIMessage("DRAFT-2")]);
  const mc = new ScriptedChatModel([next("draft"), next("done")]);
  const md = new ScriptedChatModel([new AIMessage("OK")]);
  const engine = await setup(yaml, { "m-a": ma, "m-b": mb, "m-c": mc, "m-d": md });
  const record = await (await engine.startRun("p", {})).done;

  expect(record.status).toBe("succeeded");
  // First visit: only gather has run. Second: gather's Output again, and review's.
  expect(all(mb, 0)).toContain("FOUND");
  expect(all(mb, 0)).not.toContain('Output of Step "review"');
  expect(all(mb, 1)).toContain("FOUND");
  expect(all(mb, 1)).toContain('Output of Step "review"');
  expect(all(mc, 1)).toContain("DRAFT-2");
  expect(all(mc, 1)).not.toContain("DRAFT-1");
  expect(all(md)).not.toContain("DRAFT-2");
  expect(all(md)).not.toContain("FOUND");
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
