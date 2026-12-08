import { AIMessageChunk, AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const workflow = (limits = "", guard = "{ from: a, to: b, guard: { type: output-schema } }") => `
name: Guarded
${limits}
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
  - ${guard}
`;

async function setup(yaml: string, models: Record<string, ScriptedChatModel>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/g.yaml": yaml });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model],
  });
}
const extract = (args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args, id: "t" }] });
const text = (m: ScriptedChatModel, i: number) => m.calls[i].messages.map((x) => String(x.content)).join("\n---\n");

it("an invalid Output is retried with the validation errors as feedback and never reaches the next Step until valid", async () => {
  const ma = new ScriptedChatModel([extract({ title: 42 }), extract({ title: "Hello" })]);
  const mb = new ScriptedChatModel([new AIMessage("done")]);
  const engine = await setup(workflow(), { "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("g", {})).done;

  expect(record.error).toBeUndefined();
  expect(record.status).toBe("succeeded");
  expect(ma.calls).toHaveLength(2);
  expect(text(ma, 0)).not.toMatch(/validation/i);
  expect(text(ma, 1)).toContain("title");
  expect(text(ma, 1)).toMatch(/validation/i);
  expect(JSON.parse(record.outputs.a)).toEqual({ title: "Hello" });
  expect(text(mb, 0)).toContain("Hello");
  expect(text(mb, 0)).not.toContain("42");
  expect(record.events.filter((e) => e.type === "attempt-failed")).toHaveLength(1);
  // One Turn in each of the two attempts.
  expect(record.measurements.steps.a).toMatchObject({ attempts: 2, turns: 2 });
});

it("a model that never succeeds pauses the Run after the default 3 attempts, and the next Step never starts", async () => {
  const ma = new ScriptedChatModel([
    extract({ title: 1 }),
    extract({ title: 2 }),
    extract({ title: 3 }),
    extract({ title: "late" }),
  ]);
  const mb = new ScriptedChatModel([new AIMessage("done")]);
  const engine = await setup(workflow(), { "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("g", {})).done;

  expect(record.status).toBe("paused");
  expect(record.finishedAt).toBeUndefined();
  expect(record.error).toMatch(/out of attempts/);
  expect(record.pendingResume?.step).toBe("a");
  expect(record.events).toContainEqual(expect.objectContaining({ type: "run-paused", resumable: true }));
  expect(ma.calls).toHaveLength(3);
  expect(mb.calls).toHaveLength(0);
  expect(record.outputs.a).toBeUndefined();
  const failed = record.events.filter((e) => e.type === "attempt-failed");
  expect(failed.map((e) => (e as { attempt: number }).attempt)).toEqual([1, 2, 3]);
});

it("resuming a Run out of attempts gives the Step a fresh set, told why it failed", async () => {
  const ma = new ScriptedChatModel([
    extract({ title: 1 }),
    extract({ title: 2 }),
    extract({ title: 3 }),
    extract({ title: 4 }),
    extract({ title: "ok" }),
  ]);
  const mb = new ScriptedChatModel([new AIMessage("done")]);
  const engine = await setup(workflow("maxAttempts: 2"), { "m-a": ma, "m-b": mb });
  const first = await (await engine.startRun("g", {})).done;
  expect(first.status).toBe("paused");
  expect(ma.calls).toHaveLength(2);

  const again = await (await engine.resumeRun(first.id)).done;
  expect(again.status).toBe("paused");
  expect(ma.calls).toHaveLength(4);
  expect(text(ma, 2)).toMatch(/validation/i);

  const done = await (await engine.resumeRun(first.id)).done;
  expect(done.status).toBe("succeeded");
  expect(done.error).toBeUndefined();
  expect(done.measurements.steps.a).toMatchObject({ attempts: 5, turns: 5 });
  const failed = done.events.filter((e) => e.type === "attempt-failed");
  expect(failed.map((e) => (e as { attempt: number }).attempt)).toEqual([1, 2, 1, 2]);
  expect(done.events.filter((e) => e.type === "step-started" && e.step === "a")).toHaveLength(1);
});

it("a Workflow whose output-schema Guard sits on a Step with a text Output is invalid", async () => {
  const yaml = `
name: Bad
steps:
  - { id: a, instruction: x, model: { name: m } }
  - { id: b, instruction: y, model: { name: m } }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`;
  const engine = await setup(yaml, {});
  const wf = (await engine.workflows()).find((w) => w.id === "g");
  expect(wf?.valid).toBe(false);
  expect(wf?.problems?.join(" ")).toContain("output-schema");
});
