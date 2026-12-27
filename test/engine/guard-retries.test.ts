import { AIMessageChunk, AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const workflow = (limits = "") => `
name: Checked
${limits}
steps:
  - id: a
    instruction: Extract.
    model: { name: m-a }
    output:
      fields:
        - { name: title, type: text }
  - id: b
    instruction: Use it.
    model: { name: m-b }
transitions:
  - { from: a, to: b }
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
  expect(text(ma, 0)).not.toMatch(/did not match/i);
  expect(text(ma, 1)).toContain("title");
  expect(text(ma, 1)).toMatch(/did not match/i);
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
  expect(record.pauses).toMatchObject([{ kind: "exhausted", step: "a" }]);
  expect(record.events).toContainEqual(expect.objectContaining({ type: "run-paused", kind: "exhausted", step: "a" }));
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
  expect(text(ma, 2)).toMatch(/did not match/i);

  const done = await (await engine.resumeRun(first.id)).done;
  expect(done.status).toBe("succeeded");
  expect(done.error).toBeUndefined();
  expect(done.measurements.steps.a).toMatchObject({ attempts: 5, turns: 5 });
  const failed = done.events.filter((e) => e.type === "attempt-failed");
  expect(failed.map((e) => (e as { attempt: number }).attempt)).toEqual([1, 2, 1, 2]);
  expect(done.events.filter((e) => e.type === "step-started" && e.step === "a")).toHaveLength(1);
});
