import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const step = (id: string, extra = "") => `
  - id: ${id}
    instruction: Do ${id}.
    model: { name: m-${id} }${extra}`;
const chain = (...ids: string[]) =>
  ids
    .slice(1)
    .map((to, i) => `  - { from: ${ids[i]}, to: ${to} }`)
    .join("\n");

async function open(yaml: string, models: Record<string, ScriptedChatModel> = {}, files: Record<string, string> = {}) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, ...files });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
  });
}

async function problemsOf(yaml: string) {
  const engine = await open(yaml);
  try {
    return (await engine.validateWorkflow("w"))?.problems ?? [];
  } finally {
    await engine.close();
  }
}

const bounded = (bounds: string, steps = ["a", "b", "c"], transitions = chain("a", "b", "c")) =>
  `name: W\nsteps:${steps.map((s) => step(s)).join("")}\ntransitions:\n${transitions}\ncontextBounds:\n${bounds}\n`;
const messagesOf = (problems: { message: string }[]) => problems.map((p) => p.message).join("\n");

it("accepts a connected bound of two Steps", async () => {
  expect(await problemsOf(bounded("  - { id: g, name: Plan, steps: [a, b] }"))).toEqual([]);
});

it("refuses a bound with fewer than two Steps", async () => {
  const problems = await problemsOf(bounded("  - { id: g, steps: [a] }"));
  expect(problems).toEqual([expect.objectContaining({ rule: "invalid-context-bound" })]);
  expect(messagesOf(problems)).toMatch(/at least two Steps/);
});

it("refuses a bound naming an unknown Step", async () => {
  expect(messagesOf(await problemsOf(bounded("  - { id: g, steps: [a, zzz] }")))).toMatch(/unknown Step "zzz"/);
});

it("refuses a Step in more than one bound", async () => {
  const problems = await problemsOf(bounded("  - { id: g, steps: [a, b] }\n  - { id: h, steps: [b, c] }"));
  expect(messagesOf(problems)).toMatch(/Step "b" is in more than one/);
});

it("refuses a bound whose Steps are not connected by Transitions between them", async () => {
  expect(messagesOf(await problemsOf(bounded("  - { id: g, steps: [a, c] }")))).toMatch(/not connected/);
});

it("keeps a Workflow's bounds when it is loaded, and one without bounds has none", async () => {
  const engine = await open(bounded("  - { id: g, name: Plan, steps: [a, b] }"));
  const [entry] = await engine.workflows();
  expect(entry?.workflow?.contextBounds).toEqual([{ id: "g", name: "Plan", steps: ["a", "b"] }]);
  await engine.close();
  ws.cleanup();
  const plain = await open(`name: W\nsteps:${step("a")}\n`);
  expect((await plain.workflows())[0]?.workflow?.contextBounds).toBeUndefined();
  await plain.close();
});

/** Everything a model was sent: each message's text and the tool calls it carries. */
const joined = (m: ScriptedChatModel, i = 0) =>
  m.calls[i]!.messages.map((x) =>
    [String(x.content), JSON.stringify((x as AIMessage).tool_calls ?? [])].join(" "),
  ).join("\n---\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const extract = (args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args, id: "t1" }] });
const JSON_OUT = `
    output: { type: json, schema: { type: object, properties: { plan: { type: string } }, required: [plan] } }`;

const TWO = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }${JSON_OUT}
  - id: b
    instruction: Build it.
    model: { name: m-b }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;

it("a Step continues from everything the earlier Step of its bound read, did and said", async () => {
  const ma = new ScriptedChatModel([extract({ plan: "PLAN-OUT" })]);
  const mb = new ScriptedChatModel([new AIMessage("B-DONE")]);
  const engine = await open(TWO, { "m-a": ma, "m-b": mb }, { "AGENTS.md": "WORKSPACE-RULES" });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  const seen = joined(mb);
  expect(seen).toContain("Plan it.");
  expect(seen).toContain("PLAN-OUT");
  expect(seen).toContain("Output received.");
  expect(seen.indexOf("Plan it.")).toBeLessThan(seen.indexOf("Build it."));
  // The Output made inside the bound is in the transcript, not delivered again.
  expect(seen).not.toContain('Output of Step "a"');
  expect(count(seen, "PLAN-OUT")).toBe(1);
  // The Workspace Context is held once.
  expect(count(seen, "WORKSPACE-RULES")).toBe(1);
});

it("a Step outside the bound still receives upstream Outputs, and a Workflow without bounds is unchanged", async () => {
  const ma = new ScriptedChatModel([extract({ plan: "PLAN-OUT" })]);
  const mb = new ScriptedChatModel([new AIMessage("B-DONE")]);
  const engine = await open(TWO.replace(/contextBounds:[\s\S]*$/, ""), { "m-a": ma, "m-b": mb });
  await (
    await engine.startRun("w", {})
  ).done;
  expect(joined(mb)).toContain('Output of Step "a"');
  expect(joined(mb)).not.toContain("Plan it.");
});

it("Outputs read from Steps outside the bound still arrive at a Step in it", async () => {
  const yaml = `name: W
steps:
  - id: o
    instruction: Outside.
    model: { name: m-o }
  - id: a
    instruction: Plan it.
    model: { name: m-a }
  - id: b
    instruction: Build it.
    model: { name: m-b }
    reads: [o]
transitions:
  - { from: o, to: a }
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const mo = new ScriptedChatModel([new AIMessage("OUTSIDE-OUT")]);
  const ma = new ScriptedChatModel([new AIMessage("A-OUT")]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const engine = await open(yaml, { "m-o": mo, "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  const seen = joined(mb);
  expect(seen).toContain("OUTSIDE-OUT");
  expect(seen).toContain("A-OUT");
  expect(seen).not.toContain('Output of Step "a"');
});

it("a Step in a bound is offered only its own tools, and its Turns count only its own", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
    files: {}
    maxTurns: 3
  - id: b
    instruction: Build it.
    model: { name: m-b }
    maxTurns: 1
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const read = () =>
    new AIMessageChunk({ content: "", tool_calls: [{ name: "read_file", args: { path: "AGENTS.md" }, id: "r1" }] });
  const ma = new ScriptedChatModel([read, read, new AIMessage("A-OUT")]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb }, { "AGENTS.md": "rules" });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(ma.calls[0]!.tools).toContain("read_file");
  expect(mb.calls[0]!.tools).toEqual([]);
  // B's transcript shows A calling read_file; B was not offered it.
  expect(joined(mb)).toContain("rules");
  const measures = record.events.filter((e) => e.type === "step-measured") as unknown as {
    step: string;
    measure: { turns: number };
  }[];
  expect(measures.find((e) => e.step === "a")!.measure.turns).toBe(3);
  expect(measures.find((e) => e.step === "b")!.measure.turns).toBe(1);
});

const withUsage = (text: string, input: number, output: number) =>
  new AIMessage({
    content: text,
    usage_metadata: { input_tokens: input, output_tokens: output, total_tokens: input + output },
  });
type Measured = {
  step: string;
  measure: { inputTokens: number; inheritedInputTokens: number; ownInputTokens: number };
};
const measuredOf = (record: { events: unknown[] }) =>
  record.events.filter((e) => (e as { type: string }).type === "step-measured") as Measured[];

it("splits a Step's input tokens into those it inherited from its bound and its own", async () => {
  const ma = new ScriptedChatModel([withUsage("A-OUT", 100, 50)]);
  const mb = new ScriptedChatModel([withUsage("B-OUT", 400, 20)]);
  const yaml = TWO.replace(`    model: { name: m-a }${JSON_OUT}`, "    model: { name: m-a }");
  const engine = await open(yaml, { "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("w", {})).done;
  const [a, b] = ["a", "b"].map((id) => measuredOf(record).find((e) => e.step === id)!.measure);
  // A started a fresh context: everything it was sent is its own.
  expect(a).toMatchObject({ inputTokens: 100, inheritedInputTokens: 0, ownInputTokens: 100 });
  // B was sent A's whole context (100 in + 50 out) again, and 250 more of its own.
  expect(b).toMatchObject({ inputTokens: 400, inheritedInputTokens: 150, ownInputTokens: 250 });
  expect(record.measurements.total).toMatchObject({ inheritedInputTokens: 150, ownInputTokens: 350 });
});

it("a Workflow without a bound measures no inherited tokens", async () => {
  const ma = new ScriptedChatModel([withUsage("A-OUT", 100, 50)]);
  const mb = new ScriptedChatModel([withUsage("B-OUT", 400, 20)]);
  const engine = await open(TWO.replace(/contextBounds:[\s\S]*$/, "").replace(JSON_OUT, ""), { "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.measurements.total).toMatchObject({ inheritedInputTokens: 0, ownInputTokens: 500 });
});

it("an Eval's judge is sent only the Step's own instruction and Output, never the inherited context", async () => {
  const yaml = TWO.replace(
    "    model: { name: m-b }\n",
    "    model: { name: m-b }\n    evals:\n      - { id: q, type: judge, rubric: Good?, model: { name: judge } }\n",
  ).replace(JSON_OUT, "");
  const ma = new ScriptedChatModel([new AIMessage("A-SECRET-OUT")]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const judge = new ScriptedChatModel([new AIMessage('{"score": 1, "reason": "ok"}')]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb, judge });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.scores.b).toMatchObject([{ id: "q", score: 1 }]);
  const seen = joined(judge);
  expect(seen).toContain("Build it.");
  expect(seen).toContain("B-OUT");
  expect(seen).not.toContain("A-SECRET-OUT");
  expect(seen).not.toContain("Plan it.");
});

it("a Step that inherited a context says whose context it continues, and a Step that started fresh says nothing", async () => {
  const ma = new ScriptedChatModel([new AIMessage("A-OUT")]);
  const mb = new ScriptedChatModel([new AIMessage("B-OUT")]);
  const engine = await open(TWO.replace(JSON_OUT, ""), { "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("w", {})).done;
  const started = record.events.filter((e) => e.type === "step-started") as { step: string; continues?: string }[];
  expect(started).toEqual([
    { type: "step-started", step: "a" },
    { type: "step-started", step: "b", continues: "a" },
  ]);
});

it("Performance compares a Workflow Version with a bound to one without it, by inherited and own input tokens", async () => {
  const run = async (yaml: string) => {
    const ma = new ScriptedChatModel([withUsage("A-OUT", 100, 50)]);
    const mb = new ScriptedChatModel([withUsage("B-OUT", 400, 20)]);
    const engine = await open(yaml.replace(JSON_OUT, ""), { "m-a": ma, "m-b": mb });
    await (
      await engine.startRun("w", {})
    ).done;
    return (await engine.performance()).runs[0]!;
  };
  const withBound = await run(TWO);
  ws.cleanup();
  const without = await run(TWO.replace(/contextBounds:[\s\S]*$/, ""));
  expect(withBound.steps.b).toMatchObject({ inheritedInputTokens: 150, ownInputTokens: 250 });
  expect(withBound.total).toMatchObject({ inheritedInputTokens: 150, ownInputTokens: 350 });
  expect(without.total).toMatchObject({ inheritedInputTokens: 0, ownInputTokens: 500 });
});
