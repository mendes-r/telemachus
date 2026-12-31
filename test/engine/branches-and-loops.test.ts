import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const decides = (...options: string[]) => `
    output:
      fields:
        - { name: next, type: choice, options: [${options.join(", ")}] }
    decidedBy: next`;

const BRANCH = `
name: Branch
steps:
  - id: triage
    instruction: Decide.
    model: { name: m-t }${decides("fix", "skip")}
  - id: fix
    instruction: Fix it.
    model: { name: m-f }
  - id: skip
    instruction: Skip it.
    model: { name: m-s }
transitions:
  - { from: triage, to: fix, when: [fix] }
  - { from: triage, to: skip, when: [skip] }
`;

const LOOP = `
name: Loop
steps:
  - id: implement
    instruction: Implement.
    model: { name: m-i }
  - id: review
    instruction: Review.
    model: { name: m-r }${decides("implement", "done")}
  - id: done
    instruction: Wrap up.
    model: { name: m-d }
transitions:
  - { from: implement, to: review }
  - { from: review, to: implement, when: [implement] }
  - { from: review, to: done, when: [done] }
`;

async function setup(yaml: string, models: Record<string, ScriptedChatModel>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/p.yaml": yaml });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model],
  });
}
const choose = (next: string) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { next }, id: "t" }] });
const all = (m: ScriptedChatModel, i = 0) => m.calls[i].messages.map((x) => String(x.content)).join("\n---\n");
const path = (events: { type: string }[]) =>
  events.filter((e) => e.type === "step-started").map((e) => (e as unknown as { step: string }).step);

it("a Step with several Transitions follows the declared target its model chooses", async () => {
  const mt = new ScriptedChatModel([choose("skip")]);
  const mf = new ScriptedChatModel([new AIMessage("FIXED")]);
  const ms = new ScriptedChatModel([new AIMessage("SKIPPED")]);
  const engine = await setup(BRANCH, { "m-t": mt, "m-f": mf, "m-s": ms });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(path(record.events)).toEqual(["triage", "skip"]);
  expect(mf.calls).toHaveLength(0);
  expect(all(ms)).toContain("skip");
});

it("an undeclared `next` cannot be acted on: the Step is retried with feedback", async () => {
  const mt = new ScriptedChatModel([choose("nowhere"), choose("fix")]);
  const mf = new ScriptedChatModel([new AIMessage("FIXED")]);
  const ms = new ScriptedChatModel([new AIMessage("SKIPPED")]);
  const engine = await setup(BRANCH, { "m-t": mt, "m-f": mf, "m-s": ms });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.status).toBe("succeeded");
  expect(path(record.events)).toEqual(["triage", "fix"]);
  expect(mt.calls).toHaveLength(2);
  const feedback = all(mt, 1);
  expect(feedback).toContain("nowhere");
  expect(feedback).toContain("fix");
  expect(feedback).toContain("skip");
});

it("a Step that keeps choosing an undeclared `next` pauses the Run", async () => {
  const mt = new ScriptedChatModel([choose("x"), choose("x"), choose("x")]);
  const engine = await setup(BRANCH, { "m-t": mt, "m-f": new ScriptedChatModel([]), "m-s": new ScriptedChatModel([]) });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.status).toBe("paused");
  expect(record.error).toContain("triage");
  expect(path(record.events)).toEqual(["triage"]);
});

it("loops back to an earlier Step and exits; Output visibility follows the direct predecessor on each visit", async () => {
  const mi = new ScriptedChatModel([new AIMessage("IMPL-1"), new AIMessage("IMPL-2")]);
  const mr = new ScriptedChatModel([choose("implement"), choose("done")]);
  const md = new ScriptedChatModel([new AIMessage("DONE")]);
  const engine = await setup(LOOP, { "m-i": mi, "m-r": mr, "m-d": md });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(path(record.events)).toEqual(["implement", "review", "implement", "review", "done"]);
  expect(all(mi, 0)).not.toContain("IMPL-");
  expect(all(mi, 1)).toContain('"next": "implement"'); // sees review's Output, its direct predecessor
  expect(all(mi, 1)).not.toContain("IMPL-1");
  expect(all(mr, 1)).toContain("IMPL-2");
  expect(all(mr, 1)).not.toContain("IMPL-1");
  expect(all(md)).toContain('"next": "done"');
  // Each visit starts counting Turns afresh.
  const turns = record.events.flatMap((e) => (e.type === "step-measured" ? [e.measure.turns] : []));
  expect(turns).toEqual([1, 1, 1, 1, 1]);
  // A Step's figures are the sum of its Visits.
  expect(record.measurements.steps.implement).toMatchObject({ turns: 2, visits: 2 });
  expect(record.measurements.steps.review).toMatchObject({ turns: 2, visits: 2 });
  expect(record.measurements.total).toMatchObject({ turns: 5, visits: 5 });
  expect((await engine.getRun(record.id))?.measurements).toEqual(record.measurements);
});

it("starts a new visit after a branch that skips the Step's approval", async () => {
  const approved = LOOP.replace("when: [done] }", "when: [done], guard: { type: operator-approval } }");
  const engine = await setup(approved, {
    "m-i": new ScriptedChatModel([new AIMessage("IMPL-1"), new AIMessage("IMPL-2")]),
    "m-r": new ScriptedChatModel([choose("implement"), choose("done")]),
    "m-d": new ScriptedChatModel([]),
  });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.status).toBe("paused");
  expect(path(record.events)).toEqual(["implement", "review", "implement", "review"]);
});

it("routes on the field's value, not on any Step name", async () => {
  const yaml = `
name: Route
steps:
  - id: check
    instruction: Check.
    model: { name: m-c }
    output:
      fields:
        - { name: ok, type: yes-no }
    decidedBy: ok
  - { id: ship, instruction: Ship., model: { name: m-s } }
  - { id: redo, instruction: Redo., model: { name: m-r } }
transitions:
  - { from: check, to: ship, when: [yes] }
  - { from: check, to: redo, when: [no] }
`;
  const mc = new ScriptedChatModel([
    () => new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { ok: false }, id: "t" }] }),
  ]);
  const engine = await setup(yaml, {
    "m-c": mc,
    "m-s": new ScriptedChatModel([]),
    "m-r": new ScriptedChatModel([new AIMessage("REDONE")]),
  });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(path(record.events)).toEqual(["check", "redo"]);
});

it("rejects branching Steps with nothing to decide by, and loops without an exit", async () => {
  const undecided = BRANCH.replace("\n    decidedBy: next", "");
  let engine = await setup(undecided, {});
  let wf = (await engine.workflows()).find((w) => w.id === "p");
  expect(wf?.valid).toBe(false);
  expect(wf?.problems?.join(" ")).toContain("choose the field that decides");
  ws.cleanup();

  const noExit = LOOP.replace("  - { from: review, to: done, when: [done] }\n", "");
  engine = await setup(noExit, {});
  wf = (await engine.workflows()).find((w) => w.id === "p");
  expect(wf?.valid).toBe(false);
  expect(wf?.problems?.join(" ")).toMatch(/exit|reachable/);
});
