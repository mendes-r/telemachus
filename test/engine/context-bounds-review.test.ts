import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

async function open(yaml: string, models: Record<string, ScriptedChatModel>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
  });
}

const joined = (m: ScriptedChatModel, i = 0) => m.calls[i]!.messages.map((x) => String(x.content)).join("\n---\n");
const call = (name: string, args: Record<string, unknown>) => () =>
  new AIMessage({ content: "", tool_calls: [{ id: `${name}-1`, name, args, type: "tool_call" }] });

it("a retry that has both an Answer and feedback drops only the feedback from what later Steps inherit", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    maxAttempts: 2
    questions: true
    model: { name: m-a }
    output: { type: json, schema: { type: object, properties: { plan: { type: number } }, required: [plan] } }
  - id: b
    instruction: Build it.
    model: { name: m-b }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const ma = new ScriptedChatModel([
    call("ask_operator", { question: "Which version?" }),
    call("extract", { plan: "BAD-ATTEMPT" }),
    call("extract", { plan: 7 }),
  ]);
  const mb = new ScriptedChatModel([new AIMessage("B-DONE")]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb });
  const handle = await engine.startRun("w", {});
  for (let i = 0; i < 200; i++) {
    if (((await engine.getRun(handle.id))?.events ?? []).some((e) => e.type === "question-asked")) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  await engine.answerRun(handle.id, "ANSWER-2.4.0");
  const record = await handle.done;
  expect(record.error).toBeUndefined();
  // The retry was given both the Answer and the feedback.
  const retry = joined(ma, ma.calls.length - 1);
  expect(retry).toContain("ANSWER-2.4.0");
  expect(retry).toContain("failed validation");
  // Later Steps keep the Answer and never see the failed attempt or the feedback about it.
  const seen = joined(mb);
  expect(seen).toContain("ANSWER-2.4.0");
  expect(seen).not.toContain("BAD-ATTEMPT");
  expect(seen).not.toContain("failed validation");
});

it("a loop back to the Workflow's first Step inside a bound does not hand it the Run Inputs again", async () => {
  const yaml = `name: W
inputs:
  - { name: topic, type: string }
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
  - id: b
    instruction: Review it.
    model: { name: m-b }
    output: { type: json, schema: { type: object, properties: { next: { type: string } }, required: [next] } }
  - id: z
    instruction: Done.
    model: { name: m-z }
transitions:
  - { from: a, to: b }
  - { from: b, to: a }
  - { from: b, to: z }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const ma = new ScriptedChatModel([new AIMessage("PLAN-1"), new AIMessage("PLAN-2")]);
  const mb = new ScriptedChatModel([call("extract", { next: "a" }), call("extract", { next: "z" })]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb, "m-z": new ScriptedChatModel([new AIMessage("Z")]) });
  const record = await (await engine.startRun("w", { topic: "TIDES" })).done;
  expect(record.error).toBeUndefined();
  expect(joined(ma, 0)).toContain("TIDES");
  // In the context once, not again for the second visit.
  expect(joined(ma, 1).split("TIDES")).toHaveLength(2);
});
