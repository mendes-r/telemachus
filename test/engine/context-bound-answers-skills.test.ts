import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

async function open(yaml: string, models: Record<string, ScriptedChatModel>, files: Record<string, string> = {}) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, ...files });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
  });
}

/** Everything a model was sent on a call: each message's text and the tool calls it carries. */
const joined = (m: ScriptedChatModel, i = 0) =>
  m.calls[i]!.messages.map((x) =>
    [String(x.content), JSON.stringify((x as AIMessage).tool_calls ?? [])].join(" "),
  ).join("\n---\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const asksFor = (question: string) => () =>
  new AIMessage({
    content: "",
    tool_calls: [{ id: "q1", name: "ask_operator", args: { question }, type: "tool_call" }],
  });
const loads =
  (name: string, id = "l1") =>
  () =>
    new AIMessage({ content: "", tool_calls: [{ id, name: "load_skill", args: { name }, type: "tool_call" }] });
const skillMd = (name: string, body: string) => `---\nname: ${name}\ndescription: Does ${name}\n---\n${body}\n`;

async function waitForQuestion(engine: Awaited<ReturnType<typeof open>>, id: string) {
  for (let i = 0; i < 200; i++) {
    if (((await engine.getRun(id))?.events ?? []).some((e) => e.type === "question-asked")) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("no question asked");
}

it("an Answer given to a Step reaches the later Step of its bound, which cannot ask, and not one outside it", async () => {
  const yaml = `name: W
steps:
  - { id: a, instruction: Ask first., model: { name: m-a }, questions: true }
  - { id: b, instruction: Build it., model: { name: m-b } }
  - { id: c, instruction: Outside., model: { name: m-c } }
transitions:
  - { from: a, to: b }
  - { from: b, to: c }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const ma = new ScriptedChatModel([asksFor("Which version?"), new AIMessage("A-OUT")]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const mc = new ScriptedChatModel([new AIMessage("C-OUT")]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb, "m-c": mc });
  const handle = await engine.startRun("w", {});
  await waitForQuestion(engine, handle.id);
  await engine.answerRun(handle.id, "ANSWER-2.4.0");
  const record = await handle.done;
  expect(record.error).toBeUndefined();
  expect(joined(mb)).toContain("ANSWER-2.4.0");
  // B may not ask, even though A did: it is told so and is not offered the tool.
  expect(mb.calls[0]!.tools).not.toContain("ask_operator");
  expect(joined(mb)).toContain("No Operator is available");
  // The Answer reaches a Step outside the bound only through an Output.
  expect(joined(mc)).not.toContain("ANSWER-2.4.0");
});

const TWO_SKILLED = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
    skills: { required: [plan] }
  - id: b
    instruction: Build it.
    model: { name: m-b }
    skills: { required: [plan] }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;
const PLAN = { ".claude/skills/plan/SKILL.md": skillMd("plan", "PLAN-V1") };

it("a Required Skill an earlier Step of the bound loaded is not loaded again while unchanged", async () => {
  const ma = new ScriptedChatModel([new AIMessage("A-OUT")]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const engine = await open(TWO_SKILLED, { "m-a": ma, "m-b": mb }, PLAN);
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(count(joined(mb), "PLAN-V1")).toBe(1);
  expect(record.events.filter((e) => e.type === "skill-loaded")).toEqual([
    { type: "skill-loaded", step: "a", skill: "plan", how: "required", at: expect.any(String) },
  ]);
});

it("a skill changed between Steps of the bound is loaded again", async () => {
  const ma = new ScriptedChatModel([
    () => {
      writeFileSync(join(ws.dir, ".claude/skills/plan/SKILL.md"), skillMd("plan", "PLAN-V2"));
      return new AIMessage("A-OUT");
    },
  ]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const engine = await open(TWO_SKILLED, { "m-a": ma, "m-b": mb }, PLAN);
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  const seen = joined(mb);
  expect(count(seen, "PLAN-V1")).toBe(1);
  expect(count(seen, "PLAN-V2")).toBe(1);
  expect(record.events.filter((e) => e.type === "skill-loaded")).toHaveLength(2);
});

it("a Step cannot load an Available Skill only an earlier Step of its bound declared", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
    skills: { available: [plan] }
  - id: b
    instruction: Build it.
    model: { name: m-b }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const ma = new ScriptedChatModel([loads("plan"), new AIMessage("A-OUT")]);
  const mb = new ScriptedChatModel([loads("plan", "l2"), new AIMessage("B-OUT")]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb }, PLAN);
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(mb.calls[0]!.tools).not.toContain("load_skill");
  expect(record.events).toContainEqual({ type: "skill-refused", step: "b", skill: "plan", at: expect.any(String) });
  expect(record.events).toContainEqual({
    type: "skill-loaded",
    step: "a",
    skill: "plan",
    how: "on-demand",
    at: expect.any(String),
  });
});
