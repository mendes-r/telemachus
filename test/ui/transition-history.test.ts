import { AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type RunEvent } from "../../src/engine/index.js";
import { WorkflowSchema, type Workflow } from "../../src/engine/workflow-schema.js";
import { transitionHistory } from "../../src/ui/run/transition-history.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace | undefined;
afterEach(() => ws?.cleanup());

const step = (id: string) => ({ id, instruction: id, model: { name: "m" } });
const approval = { type: "operator-approval" } as const;
const schema = { type: "output-schema" } as const;
const workflow = (transitions: Workflow["transitions"]) =>
  WorkflowSchema.parse({ name: "w", steps: ["a", "b", "c"].map(step), transitions });

const decided = (decision: "approved" | "rejected", to?: string, comment?: string): RunEvent => ({
  type: "approval-decided",
  step: "a",
  decision,
  ...(to ? { to } : {}),
  ...(comment ? { comment } : {}),
});
const failed = (...errors: string[]): RunEvent => ({
  type: "attempt-failed",
  step: "a",
  attempt: 1,
  maxAttempts: 3,
  errors,
  output: "{}",
});

describe("transitionHistory", () => {
  const both = workflow([
    { from: "a", to: "b", guard: approval },
    { from: "a", to: "c", guard: approval },
  ]);

  it("shows only the decisions recorded for this Transition", () => {
    const events = [decided("rejected", "b", "no"), decided("approved", "c")];
    expect(transitionHistory(events, both, "a", "b").decisions).toEqual([{ decision: "rejected", comment: "no" }]);
    expect(transitionHistory(events, both, "a", "c").decisions).toEqual([{ decision: "approved" }]);
  });

  it("says which other Transitions an older decision may belong to", () => {
    expect(transitionHistory([decided("rejected", undefined, "no")], both, "a", "b").decisions).toEqual([
      { decision: "rejected", comment: "no", orTo: ["c"] },
    ]);
  });

  it("gives an older decision to the Step's only approval Guard, and to no other Transition", () => {
    const one = workflow([
      { from: "a", to: "b", guard: approval },
      { from: "a", to: "c" },
    ]);
    expect(transitionHistory([decided("approved")], one, "a", "b").decisions).toEqual([{ decision: "approved" }]);
    expect(transitionHistory([decided("approved")], one, "a", "c").decisions).toEqual([]);
  });

  it("shows schema failures on a schema Guard, naming the others that share the check", () => {
    const wf = workflow([
      { from: "a", to: "b", guard: schema },
      { from: "a", to: "c", guard: schema },
    ]);
    const next = '"next" must be one of "b", "c", but was undefined';
    const history = transitionHistory([failed("title: required", next), failed(next)], wf, "a", "b");
    expect(history.schemaFailures).toEqual([{ attempt: 1, maxAttempts: 3, errors: ["title: required"] }]);
    expect(history.sharedWith).toEqual(["c"]);
  });

  it("shows no schema failures on a Transition without that Guard", () => {
    const wf = workflow([
      { from: "a", to: "b", guard: schema },
      { from: "a", to: "c" },
    ]);
    expect(transitionHistory([failed("title: required")], wf, "a", "c").schemaFailures).toEqual([]);
  });

  it("leaves out the engine's complaint about a bad `next`, which is no Guard", async () => {
    const yaml = `
name: W
steps:
  - id: a
    instruction: Choose.
    maxAttempts: 1
    model: { name: m }
    output: { type: json, schema: { type: object, properties: { title: { type: string }, next: { type: string } } } }
  - { id: b, instruction: B., model: { name: m } }
  - { id: c, instruction: C., model: { name: m } }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
  - { from: a, to: c }
`;
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
    const model = new ScriptedChatModel([
      new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: {}, id: "t" }] }),
    ]);
    const engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: () => model,
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.events.map((e) => e.type)).toContain("attempt-failed");
    const wf = workflow([
      { from: "a", to: "b", guard: schema },
      { from: "a", to: "c" },
    ]);
    expect(transitionHistory(record.events, wf, "a", "b").schemaFailures).toEqual([]);
  });
});
