import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type RunEvent, type RunRecord } from "../../src/engine/index.js";
import { finalVisit, noStream, reduceRun, replayStream, runDetails } from "../../src/ui/run-model.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

const measure = (n: number) => ({
  inputTokens: n,
  outputTokens: n * 2,
  costUsd: n / 100,
  latencyMs: n * 10,
  attempts: 1,
});
const started = (step: string): RunEvent => ({ type: "step-started", step });
const output = (step: string, text: string): RunEvent => ({ type: "step-output", step, output: text });
const requested = (step: string, text: string): RunEvent => ({ type: "approval-requested", step, output: text });
const paused = (step: string): RunEvent => ({ type: "run-paused", step, reason: "waiting for approval" });
const decided = (step: string, decision: "approved" | "rejected", comment?: string): RunEvent => ({
  type: "approval-decided",
  step,
  decision,
  comment,
});
const finished = (status: "succeeded" | "failed" | "cancelled", error?: string): RunEvent => ({
  type: "run-finished",
  status,
  error,
});

describe("reduceRun", () => {
  it("is loading, and reads as running, until the first event arrives", () => {
    const model = reduceRun([]);
    expect(model).toMatchObject({ phase: "loading", status: "running", visits: [], stepStatus: {} });
  });

  it("follows a Run that is still going: the visited Step is active and shows as running", () => {
    const model = reduceRun([{ type: "run-started" }, started("a")]);
    expect(model).toMatchObject({ phase: "live", status: "running" });
    expect(model.visits).toEqual([{ id: "a", visit: 1, state: "active" }]);
    expect(model.stepStatus).toEqual({ a: "running" });
  });

  it("follows a Run to success: every Step with Output succeeded", () => {
    const model = reduceRun([
      { type: "run-started" },
      started("a"),
      output("a", "A"),
      started("b"),
      output("b", "B"),
      finished("succeeded"),
    ]);
    expect(model).toMatchObject({ phase: "finished", status: "succeeded" });
    expect(model.visits.map((v) => [v.id, v.state, v.output])).toEqual([
      ["a", "done", "A"],
      ["b", "done", "B"],
    ]);
    expect(model.stepStatus).toEqual({ a: "succeeded", b: "succeeded" });
  });

  it("counts a Step reached again by a loop as another visit", () => {
    const model = reduceRun([
      started("a"),
      output("a", "1"),
      started("b"),
      output("b", "x"),
      started("a"),
      output("a", "2"),
      finished("succeeded"),
    ]);
    expect(model.visits.map((v) => [v.id, v.visit, v.output])).toEqual([
      ["a", 1, "1"],
      ["b", 1, "x"],
      ["a", 2, "2"],
    ]);
  });

  it("pauses at an approval Guard with the Step's Output pending and the Step waiting", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "Draft v1"),
      requested("draft", "Draft v1"),
      paused("draft"),
    ]);
    expect(model).toMatchObject({ phase: "paused", status: "paused" });
    expect(model.pending).toMatchObject({ step: "draft", output: "Draft v1" });
    expect(model.paused).toMatchObject({ step: "draft" });
    expect(model.stepStatus).toEqual({ draft: "waiting" });
  });

  it("is live again once the Operator approves, and no longer pending", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "Draft v1"),
      requested("draft", "Draft v1"),
      paused("draft"),
      decided("draft", "approved"),
      started("publish"),
    ]);
    expect(model).toMatchObject({ phase: "live", status: "running", pending: undefined, paused: undefined });
    expect(model.stepStatus).toEqual({ draft: "succeeded", publish: "running" });
  });

  it("pauses again after a rejection, with the new Output pending", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "v1"),
      requested("draft", "v1"),
      paused("draft"),
      decided("draft", "rejected", "Too long"),
      output("draft", "v2"),
      requested("draft", "v2"),
      paused("draft"),
    ]);
    expect(model.phase).toBe("paused");
    expect(model.pending).toMatchObject({ output: "v2" });
    expect(model.events.filter((e) => e.type === "approval-decided")).toHaveLength(1);
  });

  it("is paused with nothing to approve when a Step runs out of attempts and pauses the Run", () => {
    const model = reduceRun([
      started("a"),
      { type: "attempt-failed", step: "a", attempt: 1, maxAttempts: 1, errors: ["bad"], output: "x" },
      { type: "run-paused", step: "a", reason: "Step a ran out of attempts" },
    ]);
    expect(model).toMatchObject({ phase: "paused", status: "paused", pending: undefined });
    expect(model.paused).toMatchObject({ step: "a" });
    // Nothing waits for approval, so the Step doesn't say it does.
    expect(model.stepStatus).toEqual({ a: "paused" });
  });

  it("does not take an earlier approval request for the pause a later Step ends in", () => {
    const model = reduceRun([
      started("a"),
      output("a", "A"),
      requested("a", "A"),
      paused("a"),
      decided("a", "approved"),
      started("b"),
      { type: "attempt-failed", step: "b", attempt: 1, maxAttempts: 1, errors: ["bad"], output: "x" },
      { type: "run-paused", step: "b", reason: "Step b ran out of attempts" },
    ]);
    expect(model).toMatchObject({ phase: "paused", pending: undefined });
    expect(model.paused).toMatchObject({ step: "b" });
  });

  it("is finished, not paused, when the Run is cancelled while paused", () => {
    const model = reduceRun([
      started("draft"),
      output("draft", "v1"),
      requested("draft", "v1"),
      paused("draft"),
      finished("cancelled"),
    ]);
    expect(model).toMatchObject({ phase: "finished", status: "cancelled", paused: undefined, pending: undefined });
    expect(model.stepStatus).toEqual({ draft: "succeeded" });
  });

  it("shows a Step that never produced Output as failed when the Run failed, and as cancelled when cancelled", () => {
    const failed = reduceRun([started("a"), finished("failed", "boom")]);
    expect(failed.stepStatus).toEqual({ a: "failed" });
    expect(failed.finished?.error).toBe("boom");
    expect(reduceRun([started("a"), finished("cancelled")]).stepStatus).toEqual({ a: "cancelled" });
  });

  it("has a final Output only when the last Step the Run was on produced one", () => {
    const first = [started("a"), output("a", "A")];
    expect(finalVisit(reduceRun([...first, finished("succeeded")]))).toMatchObject({ id: "a", output: "A" });
    expect(finalVisit(reduceRun(first))).toBeUndefined();
    for (const status of ["failed", "cancelled"] as const)
      expect(finalVisit(reduceRun([...first, started("b"), finished(status)]))).toBeUndefined();
  });

  it("gives the same model for the same events, however they were delivered", () => {
    const events: RunEvent[] = [started("a"), output("a", "A"), requested("a", "A"), paused("a")];
    const incremental = events.map((_, i) => reduceRun(events.slice(0, i + 1))).at(-1);
    expect(incremental).toEqual(reduceRun(events));
  });
});

describe("reduceRun: a Step redone after a rejection", () => {
  const upToRejection = [
    started("a"),
    output("a", "v1"),
    requested("a", "v1"),
    paused("a"),
    decided("a", "rejected", "Too long"),
  ];

  it("reads as running, with no Output until the next one", () => {
    const model = reduceRun(upToRejection);
    expect(model.stepStatus).toEqual({ a: "running" });
    expect(model.visits).toEqual([{ id: "a", visit: 1, state: "active" }]);
  });

  it("reads as paused or failed when no Attempts are left", () => {
    expect(reduceRun([...upToRejection, paused("a")]).stepStatus).toEqual({ a: "paused" });
    expect(reduceRun([...upToRejection, finished("failed", "out")]).stepStatus).toEqual({ a: "failed" });
  });
});

// Older records could loop back to a Step without `step-started`.
const unannounced: RunEvent[] = [
  started("a"),
  { type: "step-measured", step: "a", measure: measure(1) },
  output("a", "1"),
  started("b"),
  output("b", "x"),
  { type: "activity", step: "a", text: "again" },
  { type: "step-measured", step: "a", measure: { ...measure(3), attempts: 2 } },
  output("a", "2"),
  finished("succeeded"),
];

describe("reduceRun: older records", () => {
  it("counts a Visit that was never announced", () => {
    expect(reduceRun(unannounced).visits.map((v) => [v.id, v.visit, v.output])).toEqual([
      ["a", 1, "1"],
      ["b", 1, "x"],
      ["a", 2, "2"],
    ]);
  });
});

describe("runDetails: one Visit", () => {
  const toolCall: RunEvent = { type: "tool-call", step: "a", tool: "search", args: {}, result: "none" };
  const model = reduceRun([
    started("a"),
    { type: "activity", step: "a", text: "one" },
    { type: "step-measured", step: "a", measure: measure(1) },
    output("a", "1"),
    started("a"),
    toolCall,
    { type: "activity", step: "a", text: "two" },
    { type: "attempt-failed", step: "a", attempt: 1, maxAttempts: 3, errors: ["bad"], output: "x" },
    { type: "step-measured", step: "a", measure: measure(2) },
    output("a", "2"),
    { type: "step-scored", step: "a", result: { id: "tone", score: 0.5 } },
  ]);

  it("holds only what happened in that Visit", () => {
    const first = runDetails(model, "a", 1);
    expect(first).toMatchObject({ activity: "one", toolCalls: [], rejected: [], scores: [], total: measure(1) });
    const second = runDetails(model, "a", 2);
    expect(second).toMatchObject({ activity: "two", total: measure(2) });
    expect(second.toolCalls).toHaveLength(1);
    expect(second.scores).toHaveLength(1);
    expect(second.rejected).toEqual([{ step: "a", visit: 2, attempt: 1, output: "x", errors: ["bad"] }]);
  });

  it("gives the text of the Attempt now running apart from the rejected ones", () => {
    const redo = reduceRun([
      started("a"),
      { type: "activity", step: "a", text: "first" },
      output("a", "v1"),
      decided("a", "rejected", "no"),
      { type: "activity", step: "a", text: "second" },
    ]);
    expect(runDetails(redo, "a", 1)).toMatchObject({ activity: "firstsecond", attemptActivity: "second" });
  });

  it("takes the earlier Visit's figures out of an unannounced one, which includes them", () => {
    const old = reduceRun(unannounced);
    expect(runDetails(old, "a", 1)).toMatchObject({ total: measure(1), activity: "" });
    expect(runDetails(old, "a", 2)).toMatchObject({
      activity: "again",
      total: { inputTokens: 2, outputTokens: 4, latencyMs: 20, attempts: 1 },
    });
  });
});

describe("replayStream", () => {
  const events = [started("a"), output("a", "A"), paused("a")];

  it("keeps showing what was known while a reopened stream replays it, then follows the new events", () => {
    let stream = events.reduce((s, e) => replayStream(s, "r:0", "r", e), noStream);
    stream = replayStream(stream, "r:1", "r", events[0]!);
    expect(stream.events).toEqual(events);
    for (const e of [...events.slice(1), finished("succeeded")]) stream = replayStream(stream, "r:1", "r", e);
    expect(stream.events).toEqual([...events, finished("succeeded")]);
  });

  it("carries nothing over to another Run", () => {
    const stream = events.reduce((s, e) => replayStream(s, "r:0", "r", e), noStream);
    expect(replayStream(stream, "q:0", "q", started("z")).events).toEqual([started("z")]);
  });
});

describe("runDetails", () => {
  const events: RunEvent[] = [
    started("a"),
    { type: "activity", step: "a", text: "Hel" },
    { type: "activity", step: "a", text: "lo" },
    { type: "step-measured", step: "a", measure: measure(1) },
    { type: "skill-loaded", step: "a", skill: "style", how: "required" },
    output("a", "A"),
    started("b"),
    { type: "activity", step: "b", text: "World" },
    { type: "attempt-failed", step: "b", attempt: 1, maxAttempts: 2, errors: ["bad"], output: "x" },
    { type: "step-measured", step: "b", measure: measure(2) },
    { type: "step-scored", step: "b", result: { id: "tone", score: 0.5 } },
    output("b", "B"),
    finished("succeeded"),
  ];
  const model = reduceRun(events);

  it("covers the whole Run, with the model's text in order and totals summed", () => {
    const d = runDetails(model, null);
    expect(d.activity).toBe("HelloWorld");
    expect(d.visits.map((v) => v.id)).toEqual(["a", "b"]);
    expect(d.measured).toHaveLength(2);
    expect(d.total).toEqual({ inputTokens: 3, outputTokens: 6, costUsd: 0.03, latencyMs: 30, attempts: 2 });
    expect(d.failedAttempts).toHaveLength(1);
    expect(d.scores).toHaveLength(1);
    expect(d.skillsLoaded).toHaveLength(1);
  });

  it("gives one figure per Step, counting each Attempt once after a rejection", () => {
    // The second measure of a Visit includes the first.
    const d = runDetails(
      reduceRun([
        started("a"),
        { type: "step-measured", step: "a", measure: measure(1) },
        { type: "step-measured", step: "a", measure: measure(3) },
      ]),
      null,
    );
    expect(d.measured).toEqual([{ step: "a", measure: measure(3) }]);
    expect(d.total).toEqual(measure(3));
  });

  it("narrows every list to one Step", () => {
    const d = runDetails(model, "b");
    expect(d.activity).toBe("World");
    expect(d.visits.map((v) => v.id)).toEqual(["b"]);
    expect(d.measured.map((e) => e.step)).toEqual(["b"]);
    expect(d.skillsLoaded).toEqual([]);
    expect(d.failedAttempts).toHaveLength(1);
  });
});

describe("runDetails: Tool calls", () => {
  const toolCall = (
    step: string,
    tool: string,
    args: unknown,
    result: string,
    flags: { refused?: boolean; exit?: string } = {},
  ): RunEvent => ({ type: "tool-call", step, tool, args, result, ...flags });
  const callsOf = (...events: RunEvent[]) => runDetails(reduceRun(events), null).toolCalls;

  it("lists each call with its Tool, arguments and result, in order, narrowed to one Step", () => {
    const model = reduceRun([
      started("a"),
      toolCall("a", "read_file", { path: "x" }, "contents"),
      started("b"),
      toolCall("b", "search", { pattern: "y" }, "No matches."),
    ]);
    expect(runDetails(model, null).toolCalls).toEqual([
      { step: "a", tool: "read_file", args: { path: "x" }, output: "contents", refused: false },
      { step: "b", tool: "search", args: { pattern: "y" }, output: "No matches.", refused: false },
    ]);
    expect(runDetails(model, "b").toolCalls.map((c) => c.tool)).toEqual(["search"]);
  });

  it("separates a Skill Script call into skill, script, arguments, output and exit code", () => {
    const args = { skill: "build", script: "hello.sh", args: ["a b"] };
    expect(callsOf(toolCall("a", "run_script", args, "one\ntwo\nExit code: 3", { exit: "Exit code: 3" }))).toEqual([
      {
        step: "a",
        tool: "run_script",
        args: ["a b"],
        script: { skill: "build", name: "hello.sh" },
        output: "one\ntwo",
        exit: "Exit code: 3",
        refused: false,
      },
    ]);
  });

  it("reads a script that printed nothing, one that was killed, and one called without arguments", () => {
    const args = { skill: "build", script: "s.sh" };
    const calls = callsOf(
      toolCall("a", "run_script", args, "Exit code: 0", { exit: "Exit code: 0" }),
      toolCall("a", "run_script", args, "partial\nKilled by SIGKILL (timeout 120s)", {
        exit: "Killed by SIGKILL (timeout 120s)",
      }),
    );
    expect(calls.map((c) => [c.args, c.output, c.exit])).toEqual([
      [[], "", "Exit code: 0"],
      [[], "partial", "Killed by SIGKILL (timeout 120s)"],
    ]);
  });

  it("marks as refused only the calls the engine flags, whatever their result says", () => {
    const calls = callsOf(
      toolCall("a", "run_script", { skill: "x", script: "y" }, "Refused: no", { refused: true }),
      toolCall("a", "write_file", { path: "/etc/x" }, "Refused: outside the worktree", { refused: true }),
      toolCall("a", "read_file", { path: "notes" }, "Refused: is how this file starts"),
    );
    expect(calls.map((c) => c.refused)).toEqual([true, true, false]);
  });

  it("takes how a process ended from the event, never from its output", () => {
    const [call] = callsOf(toolCall("a", "run_script", { skill: "x", script: "y" }, "Error: no\nExit code: 0"));
    expect(call).toMatchObject({ output: "Error: no\nExit code: 0" });
    expect(call!.exit).toBeUndefined();
  });
});

describe("reduceRun against the engine's own Run record", () => {
  let ws: FixtureWorkspace;
  let engine: Engine;
  afterEach(async () => {
    await engine?.close();
    ws?.cleanup();
  });

  const say = (s: string) => new AIMessage(s);
  const WORKFLOW = `
name: Approved
steps:
  - { id: draft, instruction: Draft it., maxAttempts: 3, model: { name: m-draft } }
  - { id: publish, instruction: Publish it., model: { name: m-publish } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`;
  async function open(draft: ScriptedChatModel, publish: ScriptedChatModel) {
    ws = createFixtureWorkspace({ ".telemachus/workflows/a.yaml": WORKFLOW });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: (spec) => (spec.model === "m-draft" ? draft : publish),
    });
  }

  /** The last Output of each Step the model shows, which is what the record keeps in `outputs`. */
  const lastOutputs = (record: RunRecord) =>
    Object.fromEntries(
      reduceRun(record.events).visits.flatMap((v) => (v.output === undefined ? [] : [[v.id, v.output]])),
    );

  it("agrees on a Run paused at approval, after a rejection, and on completion", async () => {
    await open(new ScriptedChatModel([say("Draft v1"), say("Draft v2")]), new ScriptedChatModel([say("published")]));

    const first = await (await engine.startRun("a", {})).done;
    expect(reduceRun(first.events)).toMatchObject({ phase: "paused", pending: first.pendingApproval });

    const second = await (await engine.rejectRun(first.id, "Too long")).done;
    expect(second.pendingApproval).toEqual({ step: "draft", output: "Draft v2" });
    expect(reduceRun(second.events)).toMatchObject({ phase: "paused", pending: second.pendingApproval });

    const done = await (await engine.approveRun(first.id)).done;
    const model = reduceRun(done.events);
    expect(model).toMatchObject({ phase: "finished", status: done.status, pending: undefined });
    expect(lastOutputs(done)).toEqual(done.outputs);
    expect(model.events.filter((e) => e.type === "approval-decided")).toHaveLength(done.approvals.length);
  });

  it("agrees on a Run paused because a Step ran out of attempts: nothing to approve, and it can be cancelled", async () => {
    ws = createFixtureWorkspace({
      ".telemachus/workflows/g.yaml": `
name: Guarded
steps:
  - id: a
    instruction: Extract.
    maxAttempts: 1
    onExhausted: pause
    model: { name: m-a }
    output: { type: json, schema: { type: object, properties: { title: { type: string } }, required: [title] } }
  - { id: b, instruction: Use it., model: { name: m-b } }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`,
    });
    const bad = new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { title: 42 }, id: "t" }] });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: () => new ScriptedChatModel([bad]),
    });
    const record = await (await engine.startRun("g", {})).done;
    expect(record.status).toBe("paused");
    expect(record.pendingApproval).toBeUndefined();
    expect(reduceRun(record.events)).toMatchObject({ phase: "paused", pending: undefined });

    const cancelled = await engine.cancelRun(record.id);
    expect(cancelled.status).toBe("cancelled");
    expect(reduceRun(cancelled.events)).toMatchObject({ phase: "finished", status: "cancelled" });
  });

  it("agrees on a Run cancelled while it waits for approval", async () => {
    await open(new ScriptedChatModel([say("Draft v1")]), new ScriptedChatModel([]));
    const paused = await (await engine.startRun("a", {})).done;
    const cancelled = await engine.cancelRun(paused.id);

    const model = reduceRun((await engine.getRun(paused.id))!.events);
    expect(cancelled.status).toBe("cancelled");
    expect(model).toMatchObject({ phase: "finished", status: cancelled.status, paused: undefined, pending: undefined });
  });
});
