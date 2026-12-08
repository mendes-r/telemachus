import { FakeHost } from "../support/fake-host.js";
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

const say = (s: string) => new AIMessage(s);
const J = (props: string) =>
  `\n    output: { type: json, schema: { type: object, properties: { ${props} }, required: [${props.split(":")[0]}] } }`;

it("a retry after a failed Guard sees its feedback, and the failed attempt never reaches later Steps", async () => {
  const yaml = `name: W
steps:
  - id: o
    instruction: Outside.
    model: { name: m-o }
  - id: a
    instruction: Plan it.
    maxAttempts: 2
    model: { name: m-a }${J("plan: { type: number }")}
  - id: b
    instruction: Build it.
    model: { name: m-b }
transitions:
  - { from: o, to: a }
  - { from: a, to: b, guard: { type: output-schema } }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const ma = new ScriptedChatModel([extract({ plan: "BAD-ATTEMPT" }), extract({ plan: 7 })]);
  const mb = new ScriptedChatModel([say("B-DONE")]);
  const engine = await open(yaml, { "m-o": new ScriptedChatModel([say("O")]), "m-a": ma, "m-b": mb });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(joined(ma, 1)).toContain("BAD-ATTEMPT");
  const seen = joined(mb);
  expect(seen).not.toContain("BAD-ATTEMPT");
  expect(count(seen, "Plan it.")).toBe(1);
  expect(seen).toContain("7");
});

it("a retry in the middle of a bound restarts from the context it inherited, not from the failed attempt", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
  - id: b
    instruction: Build it.
    maxAttempts: 2
    model: { name: m-b }${J("plan: { type: number }")}
  - id: c
    instruction: Ship it.
    model: { name: m-c }
transitions:
  - { from: a, to: b }
  - { from: b, to: c, guard: { type: output-schema } }
contextBounds:
  - { id: g, steps: [a, b, c] }
`;
  const mb = new ScriptedChatModel([extract({ plan: "BAD-ATTEMPT" }), extract({ plan: 3 })]);
  const mc = new ScriptedChatModel([say("C")]);
  const engine = await open(yaml, { "m-a": new ScriptedChatModel([say("A-OUT")]), "m-b": mb, "m-c": mc });
  expect((await (await engine.startRun("w", {})).done).error).toBeUndefined();
  expect(joined(mb, 1)).toContain("A-OUT");
  expect(joined(mb, 1)).toContain("BAD-ATTEMPT"); // as feedback
  expect(joined(mc)).not.toContain("BAD-ATTEMPT");
  expect(joined(mc)).toContain("A-OUT");
});

const APPROVED = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
  - id: b
    instruction: Build it.
    maxAttempts: 2
    model: { name: m-b }
  - id: c
    instruction: Ship it.
    model: { name: m-c }
transitions:
  - { from: a, to: b }
  - { from: b, to: c, guard: { type: operator-approval } }
contextBounds:
  - { id: g, steps: [a, b, c] }
`;

it("a retry after an Operator rejection has the comment but not the rejected attempt, which later Steps never see", async () => {
  const mb = new ScriptedChatModel([say("REJECTED-DRAFT"), say("GOOD-DRAFT")]);
  const mc = new ScriptedChatModel([say("C")]);
  const engine = await open(APPROVED, { "m-a": new ScriptedChatModel([say("A-OUT")]), "m-b": mb, "m-c": mc });
  const paused = await (await engine.startRun("w", {})).done;
  const again = await (await engine.rejectRun(paused.id, "Too vague")).done;
  expect(again.status).toBe("paused");
  expect(joined(mb, 1)).toContain("Too vague");
  expect(joined(mb, 1)).toContain("A-OUT");
  const done = await (await engine.approveRun(paused.id)).done;
  expect(done.status).toBe("succeeded");
  expect(joined(mc)).toContain("GOOD-DRAFT");
  expect(joined(mc)).not.toContain("REJECTED-DRAFT");
  expect(joined(mc)).not.toContain("Too vague");
});

it("a rejection of the bound's first Step restarts it fresh", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    maxAttempts: 2
    model: { name: m-a }
  - id: b
    instruction: Build it.
    model: { name: m-b }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  const ma = new ScriptedChatModel([say("REJECTED-PLAN"), say("GOOD-PLAN")]);
  const mb = new ScriptedChatModel([say("B")]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb });
  const paused = await (await engine.startRun("w", {})).done;
  await (
    await engine.rejectRun(paused.id, "Redo")
  ).done;
  await (
    await engine.approveRun(paused.id)
  ).done;
  expect(joined(mb)).toContain("GOOD-PLAN");
  expect(joined(mb)).not.toContain("REJECTED-PLAN");
});

it("a Run paused at an approval keeps the bound's context across a restart of the engine", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": APPROVED });
  const opts = (models: Record<string, ScriptedChatModel>) => ({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec: { model: string }) => models[spec.model]!,
  });
  const first = await openEngine(
    opts({
      "m-a": new ScriptedChatModel([say("A-OUT")]),
      "m-b": new ScriptedChatModel([say("B-OUT")]),
      "m-c": new ScriptedChatModel([]),
    }),
  );
  const paused = await (await first.startRun("w", {})).done;
  await first.close();
  const mc = new ScriptedChatModel([say("C")]);
  const second = await openEngine(
    opts({ "m-a": new ScriptedChatModel([]), "m-b": new ScriptedChatModel([]), "m-c": mc }),
  );
  const done = await (await second.approveRun(paused.id)).done;
  expect(done.status).toBe("succeeded");
  expect(joined(mc)).toContain("A-OUT");
  expect(joined(mc)).toContain("B-OUT");
  await second.close();
});

it("a loop inside a bound continues the growing context", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }
  - id: b
    instruction: Review it.
    model: { name: m-b }${J("next: { type: string }")}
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
  const ma = new ScriptedChatModel([say("PLAN-1"), say("PLAN-2")]);
  const mb = new ScriptedChatModel([extract({ next: "a" }), extract({ next: "z" })]);
  const engine = await open(yaml, { "m-a": ma, "m-b": mb, "m-z": new ScriptedChatModel([say("Z")]) });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(joined(ma, 1)).toContain("PLAN-1");
  expect(joined(mb, 1)).toContain("PLAN-2");
  expect(joined(mb, 1)).toContain("PLAN-1");
});

it("a loop to a Step outside any bound starts fresh, and entering a bound from outside starts a fresh context", async () => {
  const yaml = `name: W
steps:
  - id: o
    instruction: Outside.
    model: { name: m-o }${J("next: { type: string }")}
  - id: a
    instruction: Plan it.
    model: { name: m-a }
  - id: b
    instruction: Build it.
    model: { name: m-b }
  - id: z
    instruction: End.
    model: { name: m-z }
transitions:
  - { from: o, to: a }
  - { from: o, to: b }
  - { from: o, to: z }
  - { from: a, to: b }
  - { from: b, to: o }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  // o -> a -> b -> o -> b -> end: the second entry is in the middle, from outside.
  const mo = new ScriptedChatModel([extract({ next: "a" }), extract({ next: "b" }), extract({ next: "z" })]);
  const ma = new ScriptedChatModel([say("PLAN-1")]);
  const mb = new ScriptedChatModel([say("BUILD-1"), say("BUILD-2")]);
  const engine = await open(yaml, { "m-o": mo, "m-a": ma, "m-b": mb, "m-z": new ScriptedChatModel([say("Z")]) });
  expect((await (await engine.startRun("w", {})).done).error).toBeUndefined();
  expect(mb.calls).toHaveLength(2);
  expect(joined(mb, 1)).not.toContain("PLAN-1");
  expect(joined(mb, 1)).toContain("Build it.");
});

it("a branch inside a bound continues the context along the path taken", async () => {
  const yaml = `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { name: m-a }${J("next: { type: string }")}
  - id: x
    instruction: Left.
    model: { name: m-x }
  - id: y
    instruction: Right.
    model: { name: m-y }
transitions:
  - { from: a, to: x }
  - { from: a, to: y }
contextBounds:
  - { id: g, steps: [a, x, y] }
`;
  const mx = new ScriptedChatModel([say("X")]);
  const my = new ScriptedChatModel([say("Y")]);
  const engine = await open(yaml, { "m-a": new ScriptedChatModel([extract({ next: "y" })]), "m-x": mx, "m-y": my });
  expect((await (await engine.startRun("w", {})).done).error).toBeUndefined();
  expect(mx.calls).toHaveLength(0);
  expect(joined(my)).toContain("Plan it.");
  expect(joined(my)).toContain("Right.");
});

it("a Run paused at a subscription limit keeps the context, so the resumed Step continues from what it inherited", async () => {
  const model = "{ provider: claude-code, name: sonnet }";
  const yaml = `name: W
steps:
  - { id: a, instruction: Plan it., model: ${model} }
  - { id: b, instruction: Build it., model: ${model} }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, steps: [a, b] }
`;
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const host = new FakeHost([
    { text: "A-OUT" },
    { text: "HALF-DONE", limit: { reason: "limit", resetsAt: "2030-01-01T10:00:00.000Z" } },
    { text: "B-OUT" },
  ]);
  const opts = {
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": host },
  };
  const first = await openEngine(opts);
  const paused = await (await first.startRun("w", {})).done;
  expect(paused.status).toBe("paused");
  await first.close();
  const second = await openEngine(opts);
  const done = await (await second.resumeRun(paused.id)).done;
  expect(done.status).toBe("succeeded");
  const resumed = host.sessions[2]!.request.priorMessages!.map((m) => m.text).join("\n");
  expect(resumed).toContain("A-OUT");
  expect(resumed).not.toContain("HALF-DONE");
  await second.close();
});
