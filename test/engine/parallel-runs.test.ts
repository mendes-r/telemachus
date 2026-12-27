import { readFileSync } from "node:fs";
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEngine, type Engine, type RunEvent } from "../../src/engine/index.js";
import { runState } from "../../src/engine/run-state.js";
import { benchmarkWorkspace, measureOne } from "../support/benchmark-fixture.js";
import { FakeHost } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { decides, flow } from "../support/flow.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

// Until ticket 08 a Measurement refuses a Workflow with Parallel Paths. What its Trials do is tested here already.
vi.mock("../../src/engine/benchmark-compatibility.js", async (original) => ({
  ...(await original<object>()),
  incompatibilities: () => [],
}));

let ws: FixtureWorkspace | undefined;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
  ws = undefined;
});

/** Opens the engine, on the same Workspace when there is one: as after a restart. The Model of a Step is `m-<step>`. */
async function open(yaml: string, scripts: Record<string, ScriptItem[]>, claudeCode?: FakeHost) {
  await engine?.close();
  ws ??= createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const models = Object.fromEntries(Object.entries(scripts).map(([id, s]) => [`m-${id}`, new ScriptedChatModel(s)]));
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model] ?? new ScriptedChatModel([]),
    ...(claudeCode ? { hosts: { "claude-code": claudeCode } } : {}),
    allowParallelPaths: true,
  });
  return { engine, sent: (step: string, call: number) => sent(models[`m-${step}`]!, call) };
}

const say = (text: string) => new AIMessage(text);
const submit = (args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args, id: "t" }] });
/** Everything a model was sent in one of its calls. */
const sent = (m: ScriptedChatModel, call: number) => m.calls[call]!.messages.map((x) => String(x.content)).join("\n");

/** Something a scripted model waits for. */
function signal() {
  let done!: () => void;
  const reached = new Promise<void>((resolve) => (done = resolve));
  return { reached, done: () => done() };
}
/** "started b" and "finished b", as the Run records them. */
const course = (events: RunEvent[]) =>
  events.flatMap((e) =>
    e.type === "step-started" ? [`started ${e.step}`] : e.type === "step-output" ? [`finished ${e.step}`] : [],
  );

const DIAMOND = ["a b", "a c", "b d", "c d"];

it("each Parallel Path goes at its own pace, and the Joining Step waits for all of them", async () => {
  const second = signal();
  const { engine, sent } = await open(flow("a b b2 c d", ["a b", "a c", "b b2", "b2 d", "c d"]), {
    a: [say("A")],
    b: [say("B")],
    b2: [() => (second.done(), say("B2"))],
    // The slow path's only Step ends once the fast one's second is at work.
    c: [() => second.reached.then(() => say("C"))],
    d: [say("D")],
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record).toMatchObject({ status: "succeeded", outputs: { a: "A", b: "B", b2: "B2", c: "C", d: "D" } });
  const order = course(record.events);
  expect(order.indexOf("started b2")).toBeLessThan(order.indexOf("finished c"));
  expect(order.filter((o) => o.endsWith(" d"))).toEqual(["started d", "finished d"]);
  expect(order.at(-2)).toBe("started d");
  expect(sent("d", 0)).toContain('Output of Step "b2":\nB2');
  expect(sent("d", 0)).toContain('Output of Step "c":\nC');
});

describe("what the Joining Step receives", () => {
  const pick = decides("choices", ["x", "y", "z"]);
  const REVIEWS = ["a b [x]", "a c [y]", "a s [z]", "b d", "c d", "s d"];

  it("is only from the paths the Output picked, and it waits for no other", async () => {
    const { engine, sent } = await open(flow("a b c s d", REVIEWS, { a: pick }), {
      a: [submit({ pick: ["z", "x"] })],
      b: [say("B")],
      s: [say("S")],
      d: [say("D")],
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("succeeded");
    expect(Object.keys(record.outputs).sort()).toEqual(["a", "b", "d", "s"]);
    expect(sent("d", 0)).toContain('Output of Step "b":\nB');
    expect(sent("d", 0)).toContain('Output of Step "s":\nS');
  });

  it("holds nothing of an earlier round from a path not started this time, also when it is gone back to", async () => {
    const d = decides("choice", ["again", "on"]);
    const e = decides("choice", ["redo", "end"]);
    const { engine, sent } = await open(
      flow("a b c s d e f", [...REVIEWS, "d a [again]", "d e [on]", "e d [redo]", "e f [end]"], { a: pick, d, e }),
      {
        a: [submit({ pick: ["x", "y"] }), submit({ pick: ["y"] })],
        b: [say("B-1")],
        c: [say("C-1"), say("C-2")],
        d: [submit({ pick: "again" }), submit({ pick: "on" }), submit({ pick: "on" })],
        e: [submit({ pick: "redo" }), submit({ pick: "end" })],
        f: [say("F")],
      },
    );
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("succeeded");
    expect(sent("d", 0)).toContain("B-1");
    for (const call of [1, 2]) {
      expect(sent("d", call)).toContain("C-2");
      expect(sent("d", call)).not.toContain("B-1");
      expect(sent("d", call)).not.toContain("C-1");
    }
    // The loop back to it waits for nothing, and brings what the later Step said.
    expect(sent("d", 2)).toContain('Output of Step "e"');
  });

  it("holds nothing of an earlier round from a path that went another way this time, also when it is gone back to", async () => {
    const pick = (...options: string[]) => decides("choice", options);
    const yaml = flow(
      "a b x y c d e f",
      ["a b", "a c", "b x [x]", "b y [y]", "x d", "y d", "c d", "d a [again]", "d e [on]", "e d [redo]", "e f [end]"],
      { b: pick("x", "y"), d: pick("again", "on"), e: pick("redo", "end") },
    );
    const { engine, sent } = await open(guarded(yaml, "a b"), {
      a: [say("A-1"), say("A-2"), say("A-3")],
      b: [submit({ pick: "x" }), submit({ pick: "y" })],
      x: [say("X-1")],
      y: [say("Y-2")],
      c: [say("C-1"), say("C-2")],
      d: [submit({ pick: "again" }), submit({ pick: "on" }), submit({ pick: "on" })],
      e: [submit({ pick: "redo" }), submit({ pick: "end" })],
      f: [say("F")],
    });
    const { id, done } = await engine.startRun("w", {});
    await done;
    await (
      await engine.approveRun(id)
    ).done;
    // The second round's start is rejected once: what the paths gave before it is still an earlier round's.
    await (
      await engine.rejectRun(id, "Again")
    ).done;
    const record = await (await engine.approveRun(id)).done;
    expect(record.status).toBe("succeeded");
    expect(sent("d", 0)).toContain("X-1");
    for (const call of [1, 2]) {
      expect(sent("d", call)).toContain("Y-2");
      expect(sent("d", call)).toContain("C-2");
      expect(sent("d", call)).not.toMatch(/X-1|C-1/);
    }
    expect(sent("d", 2)).toContain('Output of Step "e"');
  });

  it("holds nothing of the paths when the Output took a way that starts none", async () => {
    const both = decides("choice", ["both", "alone"]);
    const { engine, sent } = await open(
      flow("a b c s d e", ["a b [both]", "a c [both]", "a s [alone]", "b d", "c d", "s d", "d a [again]", "d e [on]"], {
        a: both,
        d: decides("choice", ["again", "on"]),
      }),
      {
        a: [submit({ pick: "both" }), submit({ pick: "alone" })],
        b: [say("B-1")],
        c: [say("C-1")],
        s: [say("S-2")],
        d: [submit({ pick: "again" }), submit({ pick: "on" })],
        e: [say("E")],
      },
    );
    expect((await (await engine.startRun("w", {})).done).status).toBe("succeeded");
    expect(sent("d", 1)).toContain("S-2");
    expect(sent("d", 1)).not.toMatch(/B-1|C-1/);
  });
});

describe("a Step that fails the Run", () => {
  it("stops the others at once: they are measured, and are not shown as failed", async () => {
    const working = signal();
    const { engine } = await open(flow("a b c d", DIAMOND), {
      a: [say("A")],
      b: [() => working.reached.then(() => Promise.reject(new Error("model down")))],
      // It never answers, and takes no notice of being stopped.
      c: [() => (working.done(), new Promise<never>(() => {}))],
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("failed");
    expect(record.error).toContain("model down");
    const measured = record.events.filter((e) => e.type === "step-measured");
    expect(measured.find((e) => e.step === "b")).toMatchObject({ failed: true });
    const c = measured.find((e) => e.step === "c")!;
    expect(c).toMatchObject({ stopped: true, measure: { attempts: 1, visits: 1 } });
    expect(c).not.toHaveProperty("failed");
    // Its Turn ended when it was stopped.
    expect(record.events.filter((e) => "step" in e && e.step === "c").map((e) => e.type)).toEqual([
      "step-started",
      "turn",
      "turn-ended",
      "step-measured",
    ]);
    const state = runState(record.events);
    expect(state.stepStatus).toMatchObject({ b: "failed", c: "not-started" });
    expect(state.visits.map((v) => [v.id, v.state, !!v.failed])).toEqual([
      ["a", "done", false],
      ["b", "stopped", true],
      ["c", "stopped", false],
    ]);
  });

  it("closes an Operator Question another path waits on", async () => {
    const asked = signal();
    const { engine } = await open(flow("a b c d", DIAMOND, { c: "questions: true" }), {
      a: [say("A")],
      b: [() => asked.reached.then(() => Promise.reject(new Error("model down")))],
      c: [
        () =>
          new AIMessageChunk({
            content: "",
            tool_calls: [{ name: "ask_operator", args: { question: "Q?" }, id: "q" }],
          }),
      ],
    });
    const run = await engine.startRun("w", {});
    await engine.subscribe(run.id, (e) => e.type === "question-asked" && asked.done());
    const record = await run.done;
    expect(record).toMatchObject({ status: "failed", questions: [{ step: "c", outcome: "cancelled" }] });
    expect(record.events.at(-1)!.type).toBe("run-finished");
    expect(record.measurements.steps.c).toMatchObject({ questions: 1 });
  });

  it("starts no further Step in another path", async () => {
    const { engine } = await open(flow("a b c c2 d", ["a b", "a c", "c c2", "b d", "c2 d"]), {
      a: [say("A")],
      b: [() => Promise.reject(new Error("model down"))],
      c: [() => new Promise((resolve) => setTimeout(() => resolve(say("C")), 30))],
      c2: [say("C2")],
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("failed");
    expect(course(record.events)).toEqual(["started a", "finished a", "started b", "started c"]);
  });
});

const guarded = (yaml: string, ...transitions: string[]) =>
  transitions.reduce((y, t) => {
    const [from, to] = t.split(" ");
    return y.replace(`from: ${from}, to: ${to}`, `$&, guard: { type: operator-approval }`);
  }, yaml);

describe("a Parallel Path that waits on the Operator", () => {
  const APPROVE_B = guarded(flow("a b b2 c c2 d", ["a b", "b b2", "b2 d", "a c", "c c2", "c2 d"]), "b b2");

  it("leaves the others to go on, and none of them starts again once it is approved, also after a restart", async () => {
    let { engine } = await open(APPROVE_B, {
      a: [say("A")],
      b: [say("B")],
      c: [say("C")],
      c2: [say("C2")],
    });
    const paused = await (await engine.startRun("w", {})).done;
    expect(paused).toMatchObject({ status: "paused", pauses: [{ step: "b", output: "B" }] });
    expect(paused.outputs).toEqual({ a: "A", b: "B", c: "C", c2: "C2" });

    const reopened = await open(APPROVE_B, { b2: [say("B2")], d: [say("D")] });
    engine = reopened.engine;
    const record = await (await engine.approveRun(paused.id)).done;
    expect(record.error).toBeUndefined();
    expect(record).toMatchObject({ status: "succeeded", outputs: { b2: "B2", c2: "C2", d: "D" } });
    expect(course(record.events).filter((x) => x.startsWith("started"))).toHaveLength(6);
    expect(reopened.sent("d", 0)).toContain("B2");
    expect(reopened.sent("d", 0)).toContain("C2");
  });

  it("goes back into its Step when its Output is rejected", async () => {
    const { engine, sent } = await open(APPROVE_B, {
      a: [say("A")],
      b: [say("B-1"), say("B-2")],
      b2: [say("B2")],
      c: [say("C")],
      c2: [say("C2")],
      d: [say("D")],
    });
    const { id, done } = await engine.startRun("w", {});
    await done;
    const again = await (await engine.rejectRun(id, "Shorter")).done;
    expect(again).toMatchObject({ status: "paused", pauses: [{ step: "b", output: "B-2" }] });
    expect(sent("b", 1)).toContain("Shorter");
    const record = await (await engine.approveRun(id)).done;
    expect(record).toMatchObject({ status: "succeeded", measurements: { steps: { b: { attempts: 2, visits: 1 } } } });
  });

  it("is approved on its way into the Joining Step", async () => {
    const { engine } = await open(guarded(flow("a b c d", DIAMOND), "b d"), {
      a: [say("A")],
      b: [say("B")],
      c: [say("C")],
      d: [say("D")],
    });
    const paused = await (await engine.startRun("w", {})).done;
    expect(paused).toMatchObject({ status: "paused", pauses: [{ step: "b" }] });
    expect(course(paused.events)).not.toContain("started d");
    expect((await (await engine.approveRun(paused.id)).done).status).toBe("succeeded");
  });

  it("waits beside another, and each decision reaches its own, also after a restart", async () => {
    const yaml = guarded(flow("a b c d", DIAMOND), "b d", "c d");
    const first = await open(yaml, { a: [say("A")], b: [say("B")], c: [say("C-1")] });
    const paused = await (await first.engine.startRun("w", {})).done;
    expect(paused).toMatchObject({
      status: "paused",
      pauses: [
        { step: "b", to: ["d"] },
        { step: "c", to: ["d"] },
      ],
    });
    expect(await first.engine.pendingApprovals()).toMatchObject([
      { runId: paused.id, step: "b", output: "B" },
      { runId: paused.id, step: "c", output: "C-1" },
    ]);
    await expect(first.engine.approveRun(paused.id)).rejects.toMatchObject({ code: "step-required" });
    await expect(first.engine.approveRun(paused.id, "a")).rejects.toMatchObject({ code: "not-awaiting-approval" });
    const second = await (await first.engine.approveRun(paused.id, "b")).done;
    // The one that still waits is not announced again.
    expect(second.events.filter((e) => e.type === "run-paused").map((e) => e.step)).toEqual(["b", "c"]);
    expect(second).toMatchObject({ status: "paused", pauses: [{ step: "c", output: "C-1" }] });

    const { engine, sent } = await open(yaml, { c: [say("C-2")], d: [say("D")] });
    const third = await (await engine.rejectRun(paused.id, "Again")).done;
    expect(third).toMatchObject({ status: "paused", pauses: [{ step: "c", output: "C-2" }] });
    const record = await (await engine.approveRun(paused.id)).done;
    expect(record.status).toBe("succeeded");
    expect(record.approvals.map((a) => `${a.step} ${a.decision}`)).toEqual(["b approved", "c rejected", "c approved"]);
    expect(sent("d", 0)).toContain('Output of Step "b":\nB');
    expect(sent("d", 0)).toContain("C-2");
  });

  it("goes on after a limit, and after it ran out of attempts, each on its own", async () => {
    const yaml = flow("a b c d", DIAMOND, { c: "output: { fields: [{ name: n, type: number }] }" }).replace(
      "model: { name: m-b }",
      "model: { provider: claude-code, name: m-b }",
    );
    const host = new FakeHost([{ limit: { reason: "Limit reached" } }, { text: "B" }]);
    const wrong = submit({ n: "one" });
    const { engine } = await open(
      yaml.replace("name: W", "name: W\nmaxAttempts: 2"),
      { a: [say("A")], c: [wrong, wrong, wrong, submit({ n: 1 })], d: [say("D")] },
      host,
    );
    const { id, done } = await engine.startRun("w", {});
    expect(await done).toMatchObject({ status: "paused", error: "Limit reached" });
    expect((await engine.getRun(id))!.pauses).toMatchObject([
      { kind: "limit", step: "b", reason: "Limit reached" },
      { kind: "exhausted", step: "c" },
    ]);
    const second = await (await engine.resumeRun(id, "b")).done;
    expect(second).toMatchObject({ status: "paused", outputs: { b: "B" } });
    expect(second.pauses).toMatchObject([{ step: "c" }]);
    const record = await (await engine.resumeRun(id)).done;
    expect(record).toMatchObject({ status: "succeeded", measurements: { steps: { c: { attempts: 4 } } } });
  });

  describe("while another one works", () => {
    const waitsFor = async (engine: Engine, id: string, step: string) =>
      vi.waitFor(async () => expect((await engine.getRun(id))!.pauses?.map((p) => p.step) ?? []).toContain(step));
    const timely = (events: RunEvent[], type: RunEvent["type"]) => events.findIndex((e) => e.type === type);

    it("is announced once, with the Run still running, which is paused when the other has arrived", async () => {
      const go = signal();
      const { engine } = await open(APPROVE_B, {
        a: [say("A")],
        b: [say("B")],
        c: [() => go.reached.then(() => say("C"))],
        c2: [say("C2")],
      });
      let changes = 0;
      engine.onRunsChange(() => changes++);
      const run = await engine.startRun("w", {});
      await waitsFor(engine, run.id, "b");
      expect((await engine.getRun(run.id))!.status).toBe("running");
      expect(await engine.pendingApprovals()).toMatchObject([{ runId: run.id, step: "b", output: "B", to: ["b2"] }]);
      expect(changes).toBeGreaterThan(1);
      go.done();
      const paused = await run.done;
      expect(paused.status).toBe("paused");
      expect(paused.events.at(-1)).toMatchObject({ type: "paths-stopped", at: expect.any(String) });
      expect(paused.events.filter((e) => e.type === "run-paused")).toMatchObject([
        { step: "b", othersGoOn: true, at: expect.any(String) },
      ]);
    });

    it("keeps its decision until the other has stopped, and then goes on without a pause", async () => {
      const go = signal();
      const { engine } = await open(APPROVE_B, {
        a: [say("A")],
        b: [say("B-1"), say("B-2")],
        b2: [say("B2")],
        c: [() => go.reached.then(() => say("C"))],
        c2: [say("C2")],
        d: [say("D")],
      });
      const run = await engine.startRun("w", {});
      await waitsFor(engine, run.id, "b");
      await engine.rejectRun(run.id, "Shorter", "b");
      const held = (await engine.getRun(run.id))!;
      expect(held).toMatchObject({ status: "running", approvals: [{ step: "b", decision: "rejected" }] });
      expect(runState(held.events)).toMatchObject({ pauses: [], decided: [{ step: "b", comment: "Shorter" }] });
      expect(await engine.pendingApprovals()).toEqual([]);
      await expect(engine.approveRun(run.id, "b")).rejects.toMatchObject({ code: "not-awaiting-approval" });
      // It is in the saved record too.
      expect(JSON.parse(readFileSync(`${ws!.dir}/.telemachus/runs/${run.id}.json`, "utf8")).approvals).toHaveLength(1);
      go.done();
      const again = await run.done;
      expect(again).toMatchObject({ status: "paused", outputs: { b: "B-2", c2: "C2" }, pauses: [{ step: "b" }] });
      expect(timely(again.events, "decision-applied")).toBeGreaterThan(
        again.events.findIndex((e) => e.type === "step-output" && e.step === "c2"),
      );
      expect(again.events.slice(0, timely(again.events, "decision-applied")).map((e) => e.type)).not.toContain(
        "paths-stopped",
      );
      expect((await (await engine.approveRun(run.id)).done).status).toBe("succeeded");
    });

    it("takes a decision for a second path as the first one's decision has it running", async () => {
      const yaml = guarded(flow("a b b2 c c2 d", ["a b", "b b2", "b2 d", "a c", "c c2", "c2 d"]), "b b2", "c c2");
      const go = signal();
      const { engine } = await open(yaml, {
        a: [say("A")],
        b: [say("B")],
        b2: [() => go.reached.then(() => say("B2"))],
        c: [say("C")],
        c2: [say("C2")],
        d: [say("D")],
      });
      const { id, done } = await engine.startRun("w", {});
      await done;
      // Both at once: neither is lost.
      const [first] = await Promise.all([engine.approveRun(id, "b"), engine.approveRun(id, "c")]);
      expect((await engine.getRun(id))!.status).toBe("running");
      go.done();
      const record = await first.done;
      expect(record).toMatchObject({ status: "succeeded", outputs: { b2: "B2", c2: "C2" } });
      expect(record.events.filter((e) => e.type === "approval-decided").map((e) => !!e.held)).toEqual([false, true]);
    });

    it("is resumed at once after a limit, and runs when the other has stopped", async () => {
      const go = signal();
      const { engine } = await open(
        flow("a b c d", DIAMOND).replace("name: m-b", "provider: claude-code, name: m-b"),
        { a: [say("A")], c: [() => go.reached.then(() => say("C"))], d: [say("D")] },
        new FakeHost([{ limit: { reason: "Limit reached" } }, { text: "B" }]),
      );
      const run = await engine.startRun("w", {});
      await waitsFor(engine, run.id, "b");
      expect((await engine.getRun(run.id))!.error).toBeUndefined();
      await engine.resumeRun(run.id);
      go.done();
      expect(await run.done).toMatchObject({ status: "succeeded", outputs: { b: "B", c: "C", d: "D" } });
    });

    it("is cancelled with the Run", async () => {
      const { engine } = await open(APPROVE_B, {
        a: [say("A")],
        b: [say("B")],
        c: [() => new Promise<never>(() => {})],
      });
      const run = await engine.startRun("w", {});
      await waitsFor(engine, run.id, "b");
      const record = await engine.cancelRun(run.id);
      expect(record.status).toBe("cancelled");
      expect(record.pauses).toBeUndefined();
      expect(await engine.pendingApprovals()).toEqual([]);
    });
  });

  it("is not what failed the Run when another path does", async () => {
    const { engine } = await open(
      flow("a b c d", DIAMOND).replace("name: m-b", "provider: claude-code, name: m-b"),
      { a: [say("A")], c: [() => new Promise((_, reject) => setTimeout(() => reject(new Error("model down")), 30))] },
      new FakeHost([{ limit: { reason: "Limit reached" } }]),
    );
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("failed");
    expect(record.error).toContain("model down");
    expect(runState(record.events).stepStatus).toMatchObject({ b: "not-started", c: "failed" });
  });
});

it("one approval covers every path the starting Step's Output starts, and none starts before it", async () => {
  const { engine } = await open(guarded(flow("a b c d", DIAMOND), "a c"), {
    a: [say("A-1"), say("A-2")],
    b: [say("B")],
    c: [say("C")],
    d: [say("D")],
  });
  const { id, done } = await engine.startRun("w", {});
  const paused = await done;
  expect(paused).toMatchObject({ status: "paused", pauses: [{ step: "a", output: "A-1", to: ["b", "c"] }] });
  expect(course(paused.events)).toEqual(["started a", "finished a"]);
  const again = await (await engine.rejectRun(id, "No")).done;
  expect(again).toMatchObject({ status: "paused", pauses: [{ output: "A-2" }] });
  const record = await (await engine.approveRun(id)).done;
  expect(record.status).toBe("succeeded");
  expect(course(record.events).filter((x) => x.startsWith("started"))).toEqual([
    "started a",
    "started b",
    "started c",
    "started d",
  ]);
});

describe("inside a Parallel Path", () => {
  const again = decides("choice", ["again", "on"]);
  const LOOP = ["a b", "b r", "r b [again]", "r d [on]", "a c", "c d"];

  it("a loop goes round, and an Output that doesn't match its fields is tried again", async () => {
    const { engine } = await open(flow("a b r c d", LOOP, { r: again }), {
      a: [say("A")],
      b: [say("B-1"), say("B-2")],
      r: [submit({ pick: "again" }), submit({ pick: "maybe" }), submit({ pick: "on" })],
      c: [say("C")],
      d: [say("D")],
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record).toMatchObject({
      status: "succeeded",
      measurements: { steps: { b: { visits: 2 }, r: { visits: 2, attempts: 3 } } },
    });
  });

  it("a loop that never ends fails the Run, as it does outside", async () => {
    const { engine } = await open(flow("a b r c d", LOOP, { r: again }), {
      a: [say("A")],
      b: Array.from({ length: 40 }, () => say("B")),
      r: Array.from({ length: 40 }, () => submit({ pick: "again" })),
      c: [() => new Promise<never>(() => {})],
    });
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("failed");
    expect(record.error).toContain("Recursion limit");
    expect(runState(record.events).visits.find((v) => v.id === "c")).toMatchObject({ state: "stopped" });
    expect(runState(record.events).stepStatus.c).toBe("not-started");
  });

  it("a Kept Context lasts through a loop in it, and from one round of paths to the next", async () => {
    const { engine, sent } = await open(
      flow("a b r c d e", [...LOOP, "d a [again]", "d e [on]"], { b: "keepsContext: true", r: again, d: again }),
      {
        a: [say("A-1"), say("A-2")],
        b: [say("B-1"), say("B-2"), say("B-3")],
        r: [submit({ pick: "again" }), submit({ pick: "on" }), submit({ pick: "on" })],
        c: [say("C-1"), say("C-2")],
        d: [submit({ pick: "again" }), submit({ pick: "on" })],
        e: [say("E")],
      },
    );
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("succeeded");
    expect(sent("b", 1)).toContain("B-1");
    const third = sent("b", 2);
    for (const text of ["A-1", "B-1", "B-2", "A-2"]) expect(third.split(text)).toHaveLength(2);
    expect(third).not.toContain("C-1");
  });

  it("a Context Bound is shared by its Steps, and starts afresh in the next round", async () => {
    const { engine, sent } = await open(
      flow("a b b2 c c2 d e", ["a b", "b b2", "b2 d", "a c", "c c2", "c2 d", "d a [again]", "d e [on]"], { d: again }, [
        "b, b2",
        "c, c2",
      ]),
      {
        a: [say("A-1"), say("A-2")],
        b: [say("B-1"), say("B-2")],
        b2: [say("BB-1"), say("BB-2")],
        c: [say("C-1"), say("C-2")],
        c2: [say("CC-1"), say("CC-2")],
        d: [submit({ pick: "again" }), submit({ pick: "on" })],
        e: [say("E")],
      },
    );
    const record = await (await engine.startRun("w", {})).done;
    expect(record.status).toBe("succeeded");
    expect(record.events.filter((e) => e.type === "step-started" && e.continues)).toHaveLength(4);
    expect(sent("b2", 0)).toContain("Do b.");
    expect(sent("b2", 0)).not.toContain("Do c.");
    expect(sent("b", 1)).not.toContain("B-1");
    expect(sent("b2", 1)).toContain("B-2");
    expect(sent("b2", 1)).not.toContain("B-1");
    // Neither path put its old copy of the other's Output over the new one.
    for (const text of ["BB-2", "CC-2"]) expect(sent("d", 1)).toContain(text);
    expect(sent("d", 1)).not.toMatch(/BB-1|CC-1/);
  });

  it("other Steps leave the Context Bound that the starting and the Joining Step share, which starts afresh", async () => {
    const { engine, sent } = await open(
      flow("a b c d e", [...DIAMOND, "d a [again]", "d e [on]"], { d: again }, ["a, d"]),
      {
        a: [say("A-1"), say("A-2")],
        b: [say("B-1"), say("B-2")],
        c: [say("C-1"), say("C-2")],
        d: [submit({ pick: "again" }), submit({ pick: "on" })],
        e: [say("E")],
      },
    );
    expect((await (await engine.startRun("w", {})).done).status).toBe("succeeded");
    expect(sent("d", 0)).not.toContain("Do a.");
    expect(sent("a", 1)).toContain("Do d.");
    expect(sent("d", 1)).not.toContain("Do a.");
  });
});

it("a cancelled Run ends what every path was doing", async () => {
  const both = [signal(), signal()];
  const never = (i: number) => () => (both[i]!.done(), new Promise<never>(() => {}));
  const { engine } = await open(flow("a b c d", DIAMOND), { a: [say("A")], b: [never(0)], c: [never(1)] });
  const run = await engine.startRun("w", {});
  await Promise.all(both.map((s) => s.reached));
  const record = await engine.cancelRun(run.id);
  expect(record.status).toBe("cancelled");
  expect(record.events.flatMap((e) => (e.type === "turn-ended" ? [e.step] : [])).sort()).toEqual(["a", "b", "c"]);
  expect(runState(record.events).stepStatus).toMatchObject({ b: "not-started", c: "not-started" });
});

describe("in a Trial, where nobody decides", () => {
  /** Paths b and c end at a Guard, and e at none. */
  const TRIAL = guarded(
    flow("a b c e d", ["a b", "a c", "a e", "b d", "c d", "e d"], {
      e: "output: { fields: [{ name: n, type: number }] }",
    }).replace("name: W", "name: W\nmaxAttempts: 1"),
    "b d",
    "c d",
  );
  async function trial(scripts: Record<string, ScriptItem[]>) {
    const made = await benchmarkWorkspace({
      workflows: { w: TRIAL },
      cases: { one: { yaml: "grader: { type: command, run: 'false' }\n" } },
      options: {
        allowParallelPaths: true,
        chatModelFactory: ({ model }) => new ScriptedChatModel(scripts[model.slice(2)] ?? []),
      },
    });
    ({ ws, engine } = made);
    const request = { setup: await made.side("w"), k: 1, concurrency: 1, keepTrialRepositories: true };
    const { trials } = await (await measureOne(engine, request)).done;
    return { trial: trials[0]!, run: (await engine.getRun(trials[0]!.runId!))! };
  }
  const scripts = () => ({ a: [say("A")], b: [say("B")], c: [say("C")], d: [say("D")] });

  it("every Guard that waits is approved, without a pause", async () => {
    const { run } = await trial({ ...scripts(), e: [submit({ n: 1 })] });
    expect(run).toMatchObject({ status: "succeeded", outputs: { b: "B", c: "C", d: "D" } });
    expect(run.approvals.map((a) => [a.step, a.decision, a.by]).sort()).toEqual([
      ["b", "approved", "benchmark-run"],
      ["c", "approved", "benchmark-run"],
    ]);
    expect(run.events.map((e) => e.type)).not.toContain("run-paused");
  });

  it("another wait leaves no Guard unanswered, also when it came first, and is what ends the Trial", async () => {
    const slow = () => new Promise<AIMessage>((resolve) => setTimeout(() => resolve(say("B")), 50));
    const { trial: ended, run } = await trial({ ...scripts(), b: [slow], e: [submit({ n: "one" })] });
    expect(run.approvals.map((a) => a.step).sort()).toEqual(["b", "c"]);
    expect(run.events.filter((e) => e.type === "run-paused").map((e) => e.step)).toEqual(["e"]);
    expect(run.events.at(-2)).toMatchObject({ type: "paths-stopped" });
    expect(ended.error).toContain("ran out of attempts");
  });
});

describe("the elapsed time", () => {
  const after = (ms: number, text: string) => () =>
    new Promise<AIMessage>((resolve) => setTimeout(() => resolve(say(text)), ms));

  it("of a Run whose Steps overlapped is shorter than their times added up", async () => {
    const { engine } = await open(flow("a b c d", DIAMOND), {
      a: [say("A")],
      b: [after(300, "B")],
      c: [after(300, "C")],
      d: [say("D")],
    });
    const { measurements, id } = await (await engine.startRun("w", {})).done;
    expect(measurements.elapsedMs).toBeGreaterThanOrEqual(290);
    expect(measurements.elapsedMs).toBeLessThan(measurements.total.latencyMs - 200);
    expect((await engine.getRun(id))!.measurements).toEqual(measurements);
  });

  it("leaves out a path's wait, but not what another path worked meanwhile", async () => {
    const { engine } = await open(guarded(flow("a b c d", DIAMOND), "b d"), {
      a: [say("A")],
      b: [after(50, "B")],
      c: [after(300, "C")],
      d: [say("D")],
    });
    const run = await engine.startRun("w", {});
    const paused = await run.done;
    expect(paused.status).toBe("paused");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const { measurements } = await (await engine.approveRun(run.id, "b")).done;
    expect(measurements.elapsedMs).toBeGreaterThanOrEqual(290);
    expect(measurements.elapsedMs).toBeLessThan(measurements.total.latencyMs);
    // Only D came after the wait.
    expect(measurements.elapsedMs! - paused.measurements.elapsedMs!).toBeLessThan(200);
  });

  it("of a Run without Parallel Paths is the sum of its Steps' times", async () => {
    const { engine } = await open(flow("a b c", ["a b", "b c"]), {
      a: [after(60, "A")],
      b: [after(60, "B")],
      c: [after(60, "C")],
    });
    const { measurements } = await (await engine.startRun("w", {})).done;
    // The two are rounded to a millisecond apart from each other, for each Visit.
    expect(measurements.total.latencyMs - measurements.elapsedMs!).toBeGreaterThanOrEqual(0);
    expect(measurements.total.latencyMs - measurements.elapsedMs!).toBeLessThanOrEqual(6);
  });
});
