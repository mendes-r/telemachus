import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { transitionWarnings } from "../../src/engine/validation.js";
import { fakeClaudeQuery, reply as claudeReply, result, type FakeScript } from "../support/fake-claude-query.js";
import { fakeCopilot, type Script } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

/** `review` branches: to `finish` on `pass`, and back to `draft` on `revise`. `onPass` and `onRevise` add to each. */
const flow = (onPass = "", onRevise = "") => `
name: Review
steps:
  - id: draft
    instruction: Draft.
    model: { name: m-d }
  - id: review
    instruction: Review.
    model: { name: m-r }
    output:
      fields:
        - { name: verdict, type: choice, options: [pass, revise] }
        - { name: draft, type: text, required: false }
        - { name: summary, type: list, required: false }
        - { name: notes, type: text, required: false }
    decidedBy: verdict
  - id: finish
    instruction: Finish.
    model: { name: m-f }
transitions:
  - { from: draft, to: review }
  - { from: review, to: draft, when: [revise]${onRevise} }
  - { from: review, to: finish, when: [pass]${onPass} }
`;

async function setup(yaml: string, models: Record<string, ScriptedChatModel>) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/p.yaml": yaml });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model],
  });
  return engine;
}
const submit = (args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args, id: "t" }] });
const says = (text: string) => new AIMessage(text);
const all = (m: ScriptedChatModel, i = 0) => m.calls[i]!.messages.map((x) => String(x.content)).join("\n---\n");
/** What a Step was given of `review`'s Output, parsed; undefined when it wasn't given it at all. */
const received = (m: ScriptedChatModel, i = 0): unknown => {
  const found = /Output of Step "review":\n(\{[\s\S]*?\n?\})(?=\n---|\n\nOutput of Step|$)/.exec(all(m, i));
  return found ? JSON.parse(found[1]!) : undefined;
};

const PASS = { verdict: "pass", draft: "DRAFT-TEXT", summary: ["one", "two"], notes: "NOTES-TEXT" };

it("a Transition hands on only the Output Fields it names, a list whole", async () => {
  const finish = new ScriptedChatModel([says("DONE")]);
  const e = await setup(flow(", handsOn: [draft, summary]"), {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": new ScriptedChatModel([submit(PASS)]),
    "m-f": finish,
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(received(finish)).toEqual({ draft: "DRAFT-TEXT", summary: ["one", "two"] });
});

it("the selection also applies when the Run arrived over another Transition; a field left empty is omitted", async () => {
  // `finish` is entered from `fix`, never over `review`'s own Transition into it.
  const viaFix =
    flow(", handsOn: [draft, notes]").replace("{ from: review, to: draft,", "{ from: review, to: fix,") +
    "  - { from: fix, to: finish }\n";
  const yaml = viaFix.replace(
    "  - id: finish\n",
    "  - { id: fix, instruction: Fix., model: { name: m-x } }\n  - id: finish\n",
  );
  const finish = new ScriptedChatModel([says("DONE")]);
  const fix = new ScriptedChatModel([says("FIXED")]);
  const e = await setup(yaml, {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": new ScriptedChatModel([submit({ verdict: "revise", notes: "NOTES-TEXT" })]),
    "m-x": fix,
    "m-f": finish,
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(received(finish)).toEqual({ notes: "NOTES-TEXT" });
  expect(received(fix)).toEqual({ verdict: "revise", notes: "NOTES-TEXT" });
});

it("a named field missing when its Transition is taken fails the attempt, and the Step is retried", async () => {
  const review = new ScriptedChatModel([submit({ verdict: "pass", summary: [] }), submit(PASS)]);
  const finish = new ScriptedChatModel([says("DONE")]);
  const e = await setup(flow(", handsOn: [draft, summary]"), {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": review,
    "m-f": finish,
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.status).toBe("succeeded");
  expect(record.events.filter((ev) => ev.type === "attempt-failed")).toMatchObject([
    { step: "review", errors: ['draft: missing, and handed on when verdict is "pass"'] },
  ]);
  expect(all(review, 1)).toContain('draft: missing, and handed on when verdict is "pass"');
  expect(received(finish)).toEqual({ draft: "DRAFT-TEXT", summary: ["one", "two"] });
});

it("a yes/no deciding value is named as the model writes it", async () => {
  const yaml = `
name: Ship
steps:
  - id: check
    instruction: Check.
    model: { name: m-c }
    output:
      fields:
        - { name: ok, type: yes-no }
        - { name: why, type: text, required: false }
    decidedBy: ok
  - { id: ship, instruction: Ship., model: { name: m-s } }
  - { id: redo, instruction: Redo., model: { name: m-d } }
transitions:
  - { from: check, to: ship, when: ["yes"] }
  - { from: check, to: redo, when: ["no"], handsOn: [why] }
`;
  const e = await setup(yaml, {
    "m-c": new ScriptedChatModel([submit({ ok: false }), submit({ ok: false, why: "W" })]),
    "m-d": new ScriptedChatModel([says("REDONE")]),
    "m-s": new ScriptedChatModel([]),
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.events.filter((ev) => ev.type === "attempt-failed")).toMatchObject([
    { errors: ["why: missing, and handed on when ok is false"] },
  ]);
});

it("the model is told before it answers which fields each deciding value needs", async () => {
  const review = new ScriptedChatModel([submit(PASS)]);
  const e = await setup(flow(", handsOn: [draft]", ", handsOn: [draft, summary]"), {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": review,
    "m-f": new ScriptedChatModel([says("DONE")]),
  });
  await (
    await e.startRun("p", {})
  ).done;
  const extract = (review.calls[0]!.bound as { name: string; description: string }[]).find(
    (t) => t.name === "extract",
  )!;
  expect(extract.description).toContain('When verdict is "revise", also fill in draft, summary.');
  expect(extract.description).toContain('When verdict is "pass", also fill in draft.');
});

const oneStepBranches = (provider: string) =>
  flow(", handsOn: [draft]").replace("model: { name: m-r }", `model: { provider: ${provider}, name: m }`);
const TOLD = 'When verdict is "pass", also fill in draft.';

it("tells the model on Claude Code", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/p.yaml": oneStepBranches("claude-code") });
  let description = "";
  const review: FakeScript = async function* (claude) {
    await claude.nextUser();
    const tools = (await claude.listTools()) as { name: string; description?: string }[];
    description = tools.find((t) => t.name === "extract")!.description!;
    yield* claudeReply({ text: "Reviewing.", toolUses: [{ name: "mcp__tm__extract", input: PASS }] });
    await claude.call("extract", PASS, "msg_x_0");
    yield result();
  };
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => new ScriptedChatModel([says(spec.model === "m-d" ? "D1" : "DONE")]),
    hosts: { "claude-code": claudeCodeHost({ query: fakeClaudeQuery([review]).query }) },
  });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(description).toContain(TOLD);
});

it("tells the model on Copilot", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/p.yaml": oneStepBranches("copilot") });
  const review: Script = async ({ emit, call }) => {
    emit("assistant.turn_start", { turnId: "t" });
    emit("assistant.message", {
      content: "Reviewing.",
      messageId: "m1",
      toolRequests: [{ toolCallId: "c0", name: "extract", arguments: PASS }],
    });
    await call("extract", PASS);
    emit("session.idle");
  };
  const copilot = fakeCopilot([review]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => new ScriptedChatModel([says(spec.model === "m-d" ? "D1" : "DONE")]),
    hosts: {
      copilot: createCopilotHost({
        createClient: copilot.createClient,
        ghToken: async () => "gho_x",
        baseDirectory: `${ws.dir}/.cp`,
      }),
    },
  });
  const record = await (await engine.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  const tools = copilot.sessions[0]!.config.tools as { name: string; description: string }[];
  expect(tools.find((t) => t.name === "extract")!.description).toContain(TOLD);
});

it("`handsOn: []` hands on nothing: the target isn't given that Step's Output at all", async () => {
  const finish = new ScriptedChatModel([says("DONE")]);
  const e = await setup(flow(", handsOn: []"), {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": new ScriptedChatModel([submit(PASS)]),
    "m-f": finish,
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(all(finish)).not.toContain('Output of Step "review"');
  expect(all(finish)).not.toContain("DRAFT-TEXT");
});

it("naming every field is the same as naming none: all handed on, and optional fields stay optional", async () => {
  const finish = new ScriptedChatModel([says("DONE")]);
  const review = new ScriptedChatModel([submit({ verdict: "pass" })]);
  const e = await setup(flow(", handsOn: [verdict, draft, summary, notes]"), {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": review,
    "m-f": finish,
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.events.filter((ev) => ev.type === "attempt-failed")).toEqual([]);
  expect(received(finish)).toEqual({ verdict: "pass" });
});

it("`handsOn` is ignored when the Step has one Transition", async () => {
  const yaml = flow(", handsOn: [draft]")
    .replace("  - { from: review, to: draft, when: [revise] }\n", "")
    .replace("options: [pass, revise]", "options: [pass]");
  const finish = new ScriptedChatModel([says("DONE")]);
  const e = await setup(yaml, {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": new ScriptedChatModel([submit({ verdict: "pass", notes: "N" })]),
    "m-f": finish,
  });
  const record = await (await e.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(received(finish)).toEqual({ verdict: "pass", notes: "N" });
});

it("`handsOn` is ignored between two Steps of one Context Bound", async () => {
  const yaml =
    flow(", handsOn: [draft]").replace("name: m-f }", "name: m-r }") +
    "contextBounds:\n  - { id: g, steps: [review, finish] }\n";
  const shared = new ScriptedChatModel([submit({ verdict: "pass", notes: "N" }), says("DONE")]);
  const e = await setup(yaml, { "m-d": new ScriptedChatModel([says("D1")]), "m-r": shared });
  const record = await (await e.startRun("p", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.events.filter((ev) => ev.type === "attempt-failed")).toEqual([]);
});

const entry = async (e: Engine) => (await e.workflows()).find((w) => w.id === "p")!;

it("a name the Step doesn't declare is a problem on the Transition, and blocks a Run", async () => {
  const e = await setup(flow(", handsOn: [draft, drfat]"), {});
  const wf = await entry(e);
  expect(wf.valid).toBe(false);
  expect(wf.issues).toEqual([
    {
      rule: "unknown-handed-on-field",
      transition: { from: "review", to: "finish" },
      message: 'Transition review -> finish hands on "drfat", which Step "review" doesn\'t declare',
    },
  ]);
  await expect(e.startRun("p", {})).rejects.toThrow("is not valid");
});

it("an unknown name is no problem where `handsOn` doesn't apply", async () => {
  const bound = flow(", handsOn: [drfat]") + "contextBounds:\n  - { id: g, steps: [review, finish] }\n";
  expect((await entry(await setup(bound.replace("name: m-f }", "name: m-r }"), {}))).issues).toBeUndefined();
});

it("warns, without blocking a Run, when a Transition hands on nothing", async () => {
  const e = await setup(flow(", handsOn: []"), {});
  const wf = await entry(e);
  expect(wf.valid).toBe(true);
  expect(transitionWarnings(wf.workflow!)).toEqual([
    { from: "review", to: "finish", message: "review hands nothing on to finish." },
  ]);
});

it("the Run record, approval request and rejection feedback keep the whole Output", async () => {
  const review = new ScriptedChatModel([submit(PASS), submit(PASS)]);
  const finish = new ScriptedChatModel([says("DONE")]);
  const e = await setup(flow(", handsOn: [draft], guard: { type: operator-approval }"), {
    "m-d": new ScriptedChatModel([says("D1")]),
    "m-r": review,
    "m-f": finish,
  });
  const paused = await (await e.startRun("p", {})).done;
  const [waiting] = await e.pendingApprovals();
  expect(JSON.parse(waiting!.output)).toEqual(PASS);
  expect(JSON.parse(paused.outputs.review!)).toEqual(PASS);
  await (
    await e.rejectRun(paused.id, "again")
  ).done;
  expect(all(review, 1)).toContain("NOTES-TEXT");
  const done = await (await e.approveRun(paused.id)).done;
  expect(JSON.parse(done.outputs.review!)).toEqual(PASS);
  expect(received(finish)).toEqual({ draft: "DRAFT-TEXT" });
});

it("saving keeps `handsOn`, an empty one included", async () => {
  const e = await setup(flow(", handsOn: []", ", handsOn: [draft]"), {});
  const { workflow } = await entry(e);
  const saved = await e.saveWorkflow("p", { ...workflow!, name: "Renamed" });
  expect(saved.workflow!.transitions.map((t) => t.handsOn)).toEqual([undefined, ["draft"], []]);
});
