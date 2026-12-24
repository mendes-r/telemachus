import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import type { HostAdapter } from "../../src/engine/host.js";
import { validateWorkflow, workflowWarnings } from "../../src/engine/validation.js";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import { fakeClaudeQuery, reply, result, type FakeScript } from "../support/fake-claude-query.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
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

/** What `loop` runs on when the first draft is sent back and the second passes. */
const loopModels = () => ({
  "m-gather": new ScriptedChatModel([say("FACTS-1"), say("FACTS-2")]),
  "m-draft": new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2")]),
  "m-review": new ScriptedChatModel([verdict("revise", "TOO-SHORT"), verdict("pass", "GOOD")]),
  "m-publish": new ScriptedChatModel([say("OUT")]),
});

it("a Step with a Kept Context continues from its earlier Visits, and the Step it loops with sees none of them", async () => {
  const models = loopModels();
  const { "m-draft": draft, "m-review": review } = models;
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
  const models = { ...loopModels(), "m-draft": draft, "m-review": review };
  const record = await (await (await open(loop(), models)).startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  const last = sent(draft, 2);
  expect(count(last, "FACTS")).toBe(1);
  expect(count(last, "TOO-SHORT")).toBe(2);
  // Each Visit has its instruction again, where it starts.
  expect(count(last, "Draft it.")).toBe(3);
});

it("without a Kept Context, a Step in a loop starts fresh on every Visit", async () => {
  const models = loopModels();
  const draft = models["m-draft"];
  await (
    await (await open(loop({ draft: "" }), models)).startRun("w", {})
  ).done;
  expect(sent(draft, 1)).not.toContain("DRAFT-1");
  expect(sent(draft, 1)).toContain("FACTS");
});

/** gather and draft, in one Context Bound, reviewed from outside it. */
const boundLoop = (backTo: string, keeps = ", keepsContext: true") =>
  loop({ draft: "", bounds: `contextBounds:\n  - { id: g, steps: [gather, draft]${keeps} }\n` }).replace(
    "to: draft, when",
    `to: ${backTo}, when`,
  );

it("a Context Bound with a Kept Context continues when entered from outside, at whichever Step", async () => {
  const middle = loopModels();
  await (
    await (await open(boundLoop("draft"), middle)).startRun("w", {})
  ).done;
  const again = sent(middle["m-draft"], 1);
  for (const text of ["Gather it.", "FACTS-1", "DRAFT-1", "TOO-SHORT"]) expect(count(again, text)).toBe(1);
  expect(sent(middle["m-review"], 1)).not.toContain("DRAFT-1");
  await engine!.close();
  ws.cleanup();

  const first = loopModels();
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
  const models = loopModels();
  await (
    await (await open(boundLoop("draft", ""), models)).startRun("w", {})
  ).done;
  expect(sent(models["m-draft"], 1)).not.toContain("DRAFT-1");
});

it("a Required Skill already in the Kept Context is not sent again", async () => {
  const draft = new ScriptedChatModel([say("DRAFT-1"), say("DRAFT-2")]);
  const yaml = loop({ draft: "keepsContext: true\n    skills: { required: [style] }" });
  const models = { ...loopModels(), "m-draft": draft };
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
  await open(yaml, { ...loopModels(), "m-draft": before, "m-review": review });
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
  await start({ ...loopModels(), "m-draft": after, "m-review": review });
  const paused = await (await engine!.approveRun(run.id)).done;
  expect(paused.status).toBe("paused");
  for (const text of ["DRAFT-1", "DRAFT-2", "TOO-SHORT", "TOO-LONG"]) expect(count(sent(after, 0), text)).toBe(1);
  expect(sent(after, 0)).not.toContain("REJECTED-DRAFT");
  expect(sent(after, 0)).not.toContain("NOT-LIKE-THIS");
});

describe("a Visit whose host fails, or can't say what it did", () => {
  /** The Run on Claude Code, with Output Fields for the draft, so that an accepted Output ends its Visit. */
  const hosted = (yaml: string) =>
    yaml
      .replace(/model: \{ name: (.*) \}/g, "model: { provider: claude-code, name: $1 }")
      .replace("{ provider: claude-code, name: m-draft }", "$&\n    output: { fields: [{ name: text, type: text }] }");
  const guard = ", guard: { type: operator-approval }";
  const run = async (yaml: string, host: HostAdapter) => {
    ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": hosted(yaml) });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => new ScriptedChatModel([]),
      hosts: { "claude-code": host },
    });
    return (await engine.startRun("w", {})).done;
  };
  const seen: string[] = [];
  const says = (text: string): FakeScript =>
    async function* (claude) {
      seen.push(await claude.nextUser());
      yield* reply({ text });
      yield result();
    };
  /** Submits `args`, beside a call to `beside` that is never answered when the session then fails. */
  const submits = (args: object, { fails = false, beside = "" } = {}): FakeScript =>
    async function* (claude) {
      seen.push(await claude.nextUser());
      const names = ["extract", ...(beside ? [beside] : [])];
      yield* reply({ text: "Here.", toolUses: names.map((n) => ({ name: `mcp__tm__${n}`, input: args })) });
      await claude.call("extract", args);
      yield fails ? result({}, { subtype: "error_during_execution", is_error: true, errors: ["crashed"] }) : result();
    };

  it("keeps what a Visit did when its host fails after the Output, with a result for every tool call", async () => {
    seen.length = 0;
    const claude = fakeClaudeQuery([
      says("FACTS"),
      submits({ text: "DRAFT-1" }, { fails: true, beside: "load_skill" }),
      submits({ verdict: "revise", feedback: "TOO-SHORT" }),
      submits({ text: "DRAFT-2" }),
    ]);
    const record = await run(loop({ guard }), claudeCodeHost({ query: claude.query, deleteSession: async () => {} }));
    // The pause for approval ends the kept session, so the next Visit is sent the stored context.
    await (
      await engine!.approveRun(record.id)
    ).done;
    const again = seen[3]!;
    for (const text of ["Draft it.", "DRAFT-1", "FACTS", "TOO-SHORT"]) expect(again).toContain(text);
    expect(again).toContain("[result of extract]");
    expect(again.indexOf("[result of load_skill]")).toBeGreaterThan(again.indexOf("[called load_skill"));
    expect(count(again, "FACTS")).toBe(1);
  });

  it("a rejection takes away the rejected Visit only, when its host failed after the Output", async () => {
    seen.length = 0;
    /** Fails before it reports the call that submitted the Output. */
    const cutShort: FakeScript = async function* (claude) {
      seen.push(await claude.nextUser());
      await claude.call("extract", { text: "REJECTED" });
      yield result({}, { subtype: "error_during_execution", is_error: true, errors: ["crashed"] });
    };
    const claude = fakeClaudeQuery([
      says("FACTS"),
      submits({ text: "DRAFT-1" }),
      submits({ verdict: "revise", feedback: "TOO-SHORT" }),
      cutShort,
      cutShort,
      submits({ verdict: "revise", feedback: "TOO-LONG" }),
      submits({ text: "DRAFT-3" }),
    ]);
    const { id } = await run(loop({ guard }), claudeCodeHost({ query: claude.query, deleteSession: async () => {} }));
    await (
      await engine!.approveRun(id)
    ).done;
    await (
      await engine!.rejectRun(id, "NOT-LIKE-THIS")
    ).done;
    const history = (text: string) => text.split("# End of the earlier context")[0]!;
    expect(history(seen[4]!)).toContain("DRAFT-1");
    expect(history(seen[4]!)).not.toContain("REJECTED");
    // Approved this time: its Output is in the context, though the host never showed the call.
    await (
      await engine!.approveRun(id)
    ).done;
    expect(count(history(seen[6]!), "REJECTED")).toBe(1);
  });

  /** `host`, whose sessions at `silent` can't say what they added. */
  const silentAt = (host: FakeHost, silent: number[]): HostAdapter => ({
    whyNoImages: () => host.whyNoImages(),
    async startSession(request) {
      const session = await host.startSession(request);
      return silent.includes(host.sessions.length - 1) ? { ...session, transcript: undefined } : session;
    },
  });
  const submit = (args: object): FakeTurn => ({ calls: [{ name: "extract", args }], text: JSON.stringify(args) });
  const priorOf = (host: FakeHost, session: number) => JSON.stringify(host.sessions[session]!.request.priorMessages);

  it("a rejection takes away the rejected Visit only, when that Visit left nothing", async () => {
    const host = new FakeHost([
      { text: "FACTS" },
      submit({ text: "DRAFT-1" }),
      submit({ verdict: "revise", feedback: "TOO-SHORT" }),
      submit({ text: "REJECTED" }),
      submit({ text: "DRAFT-2" }),
    ]);
    const { id } = await run(loop({ guard }), silentAt(host, [3]));
    await (
      await engine!.approveRun(id)
    ).done;
    await (
      await engine!.rejectRun(id, "NOT-LIKE-THIS")
    ).done;
    expect(priorOf(host, 4)).toContain("DRAFT-1");
    expect(priorOf(host, 4)).not.toContain("REJECTED");
    expect(host.sessions[4]!.sent.flat().join()).toContain("TOO-SHORT");
  });

  it("in a Context Bound, a Step is given the Output of a Visit that left nothing in the context", async () => {
    // draft and review share a context, and loop inside it.
    const yaml = loop({ draft: "", bounds: "contextBounds:\n  - { id: g, steps: [draft, review] }\n" });
    const host = new FakeHost([
      { text: "FACTS" },
      submit({ text: "DRAFT-1" }),
      submit({ verdict: "revise", feedback: "TOO-SHORT" }),
      submit({ text: "DRAFT-2" }),
      submit({ verdict: "pass", feedback: "GOOD" }),
      { text: "OUT" },
    ]);
    const record = await run(yaml, silentAt(host, [3]));
    expect(record.error).toBeUndefined();
    expect(host.sessions[2]!.sent.flat().join()).not.toContain("DRAFT-1");
    expect(host.sessions[4]!.sent.flat().join()).toContain("DRAFT-2");
  });
});

it("measures the tokens a Visit inherited, and says whose context it continues", async () => {
  const used = (text: string, input: number, output: number) =>
    new AIMessage({
      content: text,
      usage_metadata: { input_tokens: input, output_tokens: output, total_tokens: input + output },
    });
  const draft = new ScriptedChatModel([used("DRAFT-1", 100, 50), used("DRAFT-2", 400, 20)]);
  const record = await (await (await open(loop(), { ...loopModels(), "m-draft": draft })).startRun("w", {})).done;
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
  const record = await (await (await open(loop(), { ...loopModels(), "m-draft": draft })).startRun("w", {})).done;
  expect(record.status).toBe("failed");
  expect(record.error).toMatch(/^The Kept Context of Step "draft" outgrew the context window of m-draft/);
});

describe("a warning that a Kept Context can have no effect", () => {
  type Leads = [from: string, to: string];
  /** a, b, c and d, with a Kept Context on `on`: a Step's id, or the Steps of a Context Bound. */
  const warned = (on: string | string[], transitions: Leads[]) => {
    const steps = ["a", "b", "c", "d"].map((id) => ({
      id,
      instruction: "x",
      model: "m",
      ...(id === on ? { keepsContext: true } : {}),
    }));
    const contextBounds = Array.isArray(on) ? [{ id: "g", steps: on, keepsContext: true }] : undefined;
    const wf = { name: "W", steps, transitions: transitions.map(([from, to]) => ({ from, to })), contextBounds };
    return workflowWarnings(WorkflowSchema.parse(wf), []);
  };
  const line: Leads[] = [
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

describe("a warning that a Step of a Context Bound re-reads a Kept Context", () => {
  const inside = "Different model from the previous Step in this Context Bound: it re-reads the whole context.";
  const back =
    "When the Run comes back into this Context Bound here, the Step that ran last in it may have used a different model: this Step then re-reads the whole context.";
  /** a, b and c on the models `models`, sharing a context, and r and s outside it on models of their own. */
  const warned = (models: string, transitions: string, keepsContext = true) =>
    workflowWarnings(
      WorkflowSchema.parse({
        name: "W",
        steps: [..."abcrs"].map((id, i) => ({ id, instruction: "x", model: models[i] ?? id })),
        transitions: transitions.split(" ").map(([from, to]) => ({ from, to })),
        contextBounds: [{ id: "g", steps: ["a", "b", "c"], keepsContext }],
      }),
      [..."xyrs"].map((name) => ({ name, provider: "anthropic", model: name })),
    );

  it("is given when the Run can come back to it after a Step on another model", () => {
    expect(warned("xyy", "ab bc cr ra")).toEqual([
      { step: "a", message: back },
      { step: "b", message: inside },
    ]);
    // Through more than one Step outside.
    expect(warned("xyy", "ab bc cr rs sa")).toContainEqual({ step: "a", message: back });
  });

  it("is not given when the Step that ran last is on the same model, or the context starts fresh", () => {
    expect(warned("xyx", "ab bc cr ra").map((w) => w.step)).toEqual(["b", "c"]);
    // c, on another model, can't be left for a Step outside.
    expect(warned("xxy", "ab bc br ra")).toEqual([{ step: "c", message: inside }]);
    expect(warned("xyy", "ab bc cr ra", false)).toEqual([{ step: "b", message: inside }]);
  });

  it("is given once for a Step whose model can change both ways", () => {
    expect(warned("xyx", "ab bc br rb")).toEqual([
      { step: "b", message: inside },
      { step: "c", message: inside },
    ]);
    expect(warned("xyx", "ab bc cr rb").filter((w) => w.step === "b")).toEqual([{ step: "b", message: inside }]);
  });
});
