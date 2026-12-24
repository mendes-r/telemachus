import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { validateWorkflow, workflowWarnings } from "../../src/engine/validation.js";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

type Models = Record<string, ScriptedChatModel>;
const start = async (models: Models) =>
  (engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
  }));
const open = (yaml: string, models: Models = {}, files: Record<string, string> = {}) => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, ...files });
  return start(models);
};

const say = (text: string) => new AIMessage(text);
const verdict = (value: string, feedback: string) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { verdict: value, feedback }, id: "t1" }] });
/** Everything a model was sent in one of its calls. */
const sent = (m: ScriptedChatModel, call: number) =>
  m.calls[call]!.messages.map((x) => `${String(x.content)} ${JSON.stringify((x as AIMessage).tool_calls ?? [])}`).join(
    "\n---\n",
  );
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

/** gather -> draft -> review, which sends the draft back or on to publish. */
const loop = ({ draft = "keepsContext: true", bounds = "", guard = "" } = {}) => `name: W
inputs:
  - { name: topic, type: string, required: false }
steps:
  - id: gather
    instruction: Gather it.
    model: { name: m-gather }
  - id: draft
    instruction: Draft it.
    model: { name: m-draft }
    ${draft}
  - id: review
    instruction: Review it.
    model: { name: m-review }
    output:
      fields:
        - { name: verdict, type: choice, options: [pass, revise] }
        - { name: feedback, type: text }
    decidedBy: verdict
  - id: publish
    instruction: Publish it.
    model: { name: m-publish }
transitions:
  - { from: gather, to: draft }
  - { from: draft, to: review${guard} }
  - { from: review, to: draft, when: [revise] }
  - { from: review, to: publish, when: [pass] }
${bounds}`;

it("a Step with a Kept Context continues from its earlier Visits, and the Step it loops with sees none of them", async () => {
  const draft = new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2")]);
  const review = new ScriptedChatModel([verdict("revise", "TOO-SHORT"), verdict("pass", "GOOD")]);
  const models = {
    "m-gather": new ScriptedChatModel([say("FACTS")]),
    "m-draft": draft,
    "m-review": review,
    "m-publish": new ScriptedChatModel([say("OUT")]),
  };
  const record = await (await (await open(loop(), models)).startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(sent(draft, 1)).toContain("DRAFT-1");
  expect(sent(draft, 1)).toContain("TOO-SHORT");
  expect(sent(review, 1)).toContain("DRAFT-2");
  expect(sent(review, 1)).not.toContain("DRAFT-1");
  expect(sent(review, 1)).not.toContain("Draft it.");
});

it("a return Visit is given only the Outputs produced since the last one, even when they say the same", async () => {
  const draft = new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2"), say("DRAFT-3")]);
  const review = new ScriptedChatModel([
    verdict("revise", "TOO-SHORT"),
    verdict("revise", "TOO-SHORT"),
    verdict("pass", "GOOD"),
  ]);
  const models = {
    "m-gather": new ScriptedChatModel([say("FACTS")]),
    "m-draft": draft,
    "m-review": review,
    "m-publish": new ScriptedChatModel([say("OUT")]),
  };
  const record = await (await (await open(loop(), models)).startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  const last = sent(draft, 2);
  expect(count(last, "FACTS")).toBe(1);
  expect(count(last, "TOO-SHORT")).toBe(2);
  // Each Visit has its instruction again, where it starts.
  expect(count(last, "Draft it.")).toBe(3);
});

it("without a Kept Context, a Step in a loop starts fresh on every Visit", async () => {
  const draft = new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2")]);
  const models = {
    "m-gather": new ScriptedChatModel([say("FACTS")]),
    "m-draft": draft,
    "m-review": new ScriptedChatModel([verdict("revise", "TOO-SHORT"), verdict("pass", "GOOD")]),
    "m-publish": new ScriptedChatModel([say("OUT")]),
  };
  await (
    await (await open(loop({ draft: "" }), models)).startRun("w", {})
  ).done;
  expect(sent(draft, 1)).not.toContain("DRAFT-1");
  expect(sent(draft, 1)).toContain("FACTS");
});

/** plan -> draft, in one Context Bound, reviewed from outside it. */
const boundLoop = (backTo: string, keeps = ", keepsContext: true") =>
  loop({ draft: "", bounds: `contextBounds:\n  - { id: g, steps: [gather, draft]${keeps} }\n` }).replace(
    "to: draft, when",
    `to: ${backTo}, when`,
  );
const boundModels = () => ({
  "m-gather": new ScriptedChatModel([say("FACTS-1"), say("FACTS-2")]),
  "m-draft": new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2")]),
  "m-review": new ScriptedChatModel([verdict("revise", "TOO-SHORT"), verdict("pass", "GOOD")]),
  "m-publish": new ScriptedChatModel([say("OUT")]),
});

it("a Context Bound with a Kept Context continues when entered from outside, at whichever Step", async () => {
  const middle = boundModels();
  await (
    await (await open(boundLoop("draft"), middle)).startRun("w", {})
  ).done;
  const again = sent(middle["m-draft"], 1);
  for (const text of ["Gather it.", "FACTS-1", "DRAFT-1", "TOO-SHORT"]) expect(count(again, text)).toBe(1);
  expect(sent(middle["m-review"], 1)).not.toContain("DRAFT-1");
  await engine!.close();
  ws.cleanup();

  const first = boundModels();
  await (
    await (await open(boundLoop("gather"), first)).startRun("w", { topic: "TOPIC" })
  ).done;
  expect(sent(first["m-gather"], 1)).toContain("DRAFT-1");
  expect(sent(first["m-gather"], 1)).toContain("TOO-SHORT");
  // The Run Inputs are in the context already.
  expect(count(sent(first["m-gather"], 1), "TOPIC")).toBe(1);
  expect(sent(first["m-draft"], 1)).toContain("FACTS-2");
});

it("a Context Bound without one still starts fresh when entered from outside", async () => {
  const models = boundModels();
  await (
    await (await open(boundLoop("draft", ""), models)).startRun("w", {})
  ).done;
  expect(sent(models["m-draft"], 1)).not.toContain("DRAFT-1");
});

it("a Required Skill already in the Kept Context is not sent again", async () => {
  const draft = new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2")]);
  const yaml = loop({ draft: "keepsContext: true\n    skills: { required: [style] }" });
  const models = { ...boundModels(), "m-draft": draft };
  const skill = "---\nname: style\ndescription: How to write\n---\nHOUSE-STYLE\n";
  await (
    await (await open(yaml, models, { ".claude/skills/style/SKILL.md": skill })).startRun("w", {})
  ).done;
  expect(count(sent(draft, 0), "HOUSE-STYLE")).toBe(1);
  expect(count(sent(draft, 1), "HOUSE-STYLE")).toBe(1);
});

it("a draft the Operator rejected never reaches a later Visit, and the earlier Visits outlive the rejection, and a restart", async () => {
  const yaml = loop({ guard: ", guard: { type: operator-approval }" });
  const review = new ScriptedChatModel([verdict("revise", "TOO-SHORT"), verdict("revise", "TOO-LONG")]);
  const before = new ScriptedChatModel([say("DRAFT-1"), say("REJECTED-DRAFT"), say("DRAFT-2")]);
  await open(yaml, { ...boundModels(), "m-draft": before, "m-review": review });
  const run = await (await engine!.startRun("w", {})).done;
  await (
    await engine!.approveRun(run.id)
  ).done;
  await (
    await engine!.rejectRun(run.id, "NOT-LIKE-THIS")
  ).done;
  const retry = sent(before, 2);
  expect(retry).toContain("DRAFT-1");
  expect(retry).toContain("NOT-LIKE-THIS");
  // The retry is the same Visit, so it is given that Visit's feedback again.
  expect(count(retry, "TOO-SHORT")).toBe(1);

  await engine!.close();
  const after = new ScriptedChatModel([say("DRAFT-3")]);
  await start({ ...boundModels(), "m-draft": after, "m-review": review });
  const paused = await (await engine!.approveRun(run.id)).done;
  expect(paused.status).toBe("paused");
  for (const text of ["DRAFT-1", "DRAFT-2", "TOO-SHORT", "TOO-LONG"]) expect(count(sent(after, 0), text)).toBe(1);
  expect(sent(after, 0)).not.toContain("REJECTED-DRAFT");
  expect(sent(after, 0)).not.toContain("NOT-LIKE-THIS");
});

it("measures the tokens a Visit inherited, and says whose context it continues", async () => {
  const used = (text: string, input: number, output: number) =>
    new AIMessage({
      content: text,
      usage_metadata: { input_tokens: input, output_tokens: output, total_tokens: input + output },
    });
  const draft = new ScriptedChatModel([used("DRAFT-1", 100, 50), used("DRAFT-2", 400, 20)]);
  const record = await (await (await open(loop(), { ...boundModels(), "m-draft": draft })).startRun("w", {})).done;
  expect(record.measurements.steps.draft).toMatchObject({
    inputTokens: 500,
    inheritedInputTokens: 150,
    ownInputTokens: 350,
    visits: 2,
  });
  const visits = record.events.filter((e) => e.type === "step-started" && e.step === "draft");
  expect(visits.map((e) => (e as { continues?: string }).continues)).toEqual([undefined, "draft"]);
});

it("saves and loads the setting, on a Step and on a bound, and writes it only when on", async () => {
  const e = await open(
    loop({ bounds: "contextBounds:\n  - { id: g, steps: [review, publish], keepsContext: true }\n" }),
  );
  const wf = (await e.workflows())[0]!.workflow!;
  const kept = await e.saveWorkflow("copy", wf);
  expect(kept.workflow?.steps.find((s) => s.id === "draft")?.keepsContext).toBe(true);
  expect(kept.workflow?.contextBounds?.[0]?.keepsContext).toBe(true);
  const off = await e.saveWorkflow("copy", {
    ...wf,
    steps: wf.steps.map((s) => ({ ...s, keepsContext: false })),
    contextBounds: wf.contextBounds!.map((b) => ({ ...b, keepsContext: false })),
  });
  expect(JSON.stringify(off.workflow)).not.toContain("keepsContext");
});

it("refuses the setting on a Step in a Context Bound: the bound decides what its Steps remember", async () => {
  const bounds = "contextBounds:\n  - { id: g, steps: [gather, draft] }\n";
  const problems = async (yaml: string) => {
    const e = await open(yaml);
    const found = (await e.validateWorkflow("w"))!.problems.filter((p) => p.rule === "invalid-context-bound");
    await e.close();
    ws.cleanup();
    return found;
  };
  expect(await problems(loop({ bounds }))).toEqual([
    {
      rule: "invalid-context-bound",
      step: "draft",
      message:
        'Step "draft" can\'t have a Kept Context of its own: it is in Context Bound "g", which decides what it remembers',
    },
  ]);
  expect(await problems(loop({ draft: "", bounds }))).toEqual([]);
  expect(await problems(loop())).toEqual([]);
});

it("an API Provider's overflow names the Step whose Kept Context outgrew the model", async () => {
  const draft = new ScriptedChatModel([
    say("DRAFT-1"),
    () => {
      throw Object.assign(new Error("prompt is too long: 210000 tokens > 200000 maximum"), { status: 400 });
    },
  ]);
  const record = await (await (await open(loop(), { ...boundModels(), "m-draft": draft })).startRun("w", {})).done;
  expect(record.status).toBe("failed");
  expect(record.error).toMatch(/^The Kept Context of Step "draft" outgrew the context window of m-draft/);
});

describe("a warning that a Kept Context can have no effect", () => {
  type Edge = [from: string, to: string];
  /** a, b, c and d, with a Kept Context on `on`: a Step's id, or the Steps of a Context Bound. */
  const warned = (on: string | string[], edges: Edge[]) => {
    const steps = ["a", "b", "c", "d"].map((id) => ({
      id,
      instruction: "x",
      model: "m",
      ...(id === on ? { keepsContext: true } : {}),
    }));
    const contextBounds = Array.isArray(on) ? [{ id: "g", steps: on, keepsContext: true }] : undefined;
    const transitions = edges.map(([from, to]) => ({ from, to }));
    return workflowWarnings(WorkflowSchema.parse({ name: "W", steps, transitions, contextBounds }), []);
  };
  const line: Edge[] = [
    ["a", "b"],
    ["b", "c"],
    ["c", "d"],
  ];

  it("is given for a Step no loop leads back to, which a loop elsewhere does not change", () => {
    const message = 'Step "a" keeps its context between Visits, but no loop leads back to it, so this has no effect.';
    expect(warned("a", line)).toEqual([{ step: "a", message }]);
    expect(warned("a", [...line, ["c", "b"]])).toEqual([{ step: "a", message }]);
  });

  it("is not given for a Step in a loop, however long, or one that leads to itself", () => {
    expect(warned("b", [...line, ["c", "b"]])).toEqual([]);
    expect(warned("a", [...line, ["d", "a"]])).toEqual([]);
    expect(warned("b", [...line, ["b", "b"]])).toEqual([]);
  });

  it("is given for a Context Bound unless a loop leaves it and comes back", () => {
    const message =
      'Context Bound "g" keeps its context between Visits, but no loop leaves it and comes back, so this has no effect.';
    expect(warned(["a", "b"], line)).toEqual([{ bound: "g", message }]);
    // A loop inside it continues the context anyway.
    expect(warned(["a", "b"], [...line, ["b", "a"]])).toEqual([{ bound: "g", message }]);
    // Back in at another Step than it was left from, through more than one Step outside.
    expect(warned(["a", "b"], [...line, ["d", "a"]])).toEqual([]);
  });

  it("is a warning, not a problem, and is not added to the problem of a Step whose bound decides", () => {
    const wf = WorkflowSchema.parse({
      name: "W",
      steps: ["a", "b"].map((id) => ({ id, instruction: "x", model: "m", keepsContext: id === "a" })),
      transitions: [{ from: "a", to: "b" }],
    });
    expect(workflowWarnings(wf, [])).toHaveLength(1);
    expect(validateWorkflow(wf, undefined, [{ name: "m", provider: "anthropic", model: "m" }])).toEqual([]);
    const bound = { ...wf, contextBounds: [{ id: "g", steps: ["a", "b"] }] };
    expect(workflowWarnings(bound, [])).toEqual([]);
  });
});
