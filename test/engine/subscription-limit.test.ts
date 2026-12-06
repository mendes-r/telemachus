import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type RunHandle } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { reduceRun, runDetails } from "../../src/ui/run-model.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const model = "{ provider: claude-code, name: sonnet }";
const WORKFLOW = `
name: Two
steps:
  - { id: a, instruction: First., model: ${model} }
  - { id: b, instruction: Second., maxAttempts: 1, files: { write: true }, model: ${model} }
transitions:
  - { from: a, to: b }
`;

const usage = { inputTokens: 10, outputTokens: 1 };
const RESETS = "2030-01-01T10:00:00.000Z";
const limit = { reason: "Five-hour limit reached", resetsAt: RESETS };
const hitInB: FakeTurn[] = [
  { text: "A done.", usage },
  { calls: [{ name: "write_file", args: { path: "half.txt", content: "x" } }], usage },
  { usage, limit },
];

async function start(script: FakeTurn[], yaml = WORKFLOW) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  const host = new FakeHost([...script]);
  const reopen = async () =>
    (engine = await openEngine({
      workspaceDir: ws.dir,
      env: {},
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { "claude-code": host },
    }));
  const opened = await reopen();
  const handle: RunHandle = await opened.startRun("w", {});
  return { engine: opened, host, reopen, id: handle.id, record: await handle.done };
}

describe("a subscription limit", () => {
  it("pauses the Run, recording the reason and the reset time", async () => {
    const { record } = await start(hitInB);

    expect(record.status).toBe("paused");
    expect(record.pendingResume).toEqual({ step: "b", ...limit });
    expect(record.error).toBe("Five-hour limit reached");
    expect(record.events.at(-1)).toEqual({ type: "run-paused", step: "b", limit: true, ...limit });
    // The interrupted attempt's tokens and Turns are measured, but it is not counted as an attempt.
    expect(record.measurements.steps.b).toMatchObject({ inputTokens: 20, turns: 2, attempts: 0 });
  });

  it("resumes the interrupted Step from its start, after a restart too, without counting an attempt", async () => {
    const { engine: first, host, reopen, id } = await start([...hitInB, { text: "B done.", usage }]);
    await first.close();
    const second = await reopen();
    const record = await (await second.resumeRun(id)).done;

    expect(record.error).toBeUndefined();
    expect(record.status).toBe("succeeded");
    expect(record.pendingResume).toBeUndefined();
    expect(record.outputs).toEqual({ a: "A done.", b: "B done." });
    // Step a was not run again.
    expect(host.sessions.map((s) => s.request.systemPrompt.split("\n").at(-3))).toEqual([
      "First.",
      "Second.",
      "Second.",
    ]);
    expect(host.sessions[2].sent).toEqual(host.sessions[1].sent);
    expect(record.events.filter((e) => e.type === "step-started")).toHaveLength(2);
    expect(record.events).toContainEqual({ type: "run-resumed", step: "b" });
    expect(record.measurements.steps.b).toMatchObject({ inputTokens: 30, turns: 3, attempts: 1 });
    expect(record.measurements.total).toMatchObject({ inputTokens: 40, turns: 4, attempts: 2 });

    const view = reduceRun(record.events);
    expect(view.visits.map((v) => [v.id, v.state])).toEqual([
      ["a", "done"],
      ["b", "done"],
    ]);
    // The view does not count the interrupted attempt's tokens twice.
    expect(runDetails(view, null).total).toMatchObject({ inputTokens: 40, turns: 4, attempts: 2 });
  });

  it("can pause the same Run again", async () => {
    const { engine, id } = await start([...hitInB, { usage, limit }, { text: "B done.", usage }]);
    expect((await (await engine.resumeRun(id)).done).status).toBe("paused");
    const record = await (await engine.resumeRun(id)).done;
    expect(record.status).toBe("succeeded");
    expect(record.measurements.steps.b).toMatchObject({ turns: 4, attempts: 1 });
  });

  it("keeps the Guard feedback of the attempt it interrupted", async () => {
    const yaml = `
name: Guarded
steps:
  - { id: a, instruction: Decide., maxAttempts: 2, model: ${model}, output: { type: json, schema: { type: object, properties: { n: { type: number } }, required: [n] } } }
  - { id: b, instruction: Use it., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`;
    const submit = (n: unknown): FakeTurn => ({ calls: [{ name: "extract", args: { n } }] });
    const { engine, host, id } = await start([submit("x"), { limit }, submit(1), { text: "ok" }], yaml);
    const record = await (await engine.resumeRun(id)).done;
    expect(record.status).toBe("succeeded");
    expect(host.sessions[2].sent[0].join()).toContain("failed validation");
    expect(record.measurements.steps.a.attempts).toBe(2);
  });

  it("can be cancelled instead", async () => {
    const { engine, id } = await start(hitInB);
    const record = await engine.cancelRun(id);
    expect(record.status).toBe("cancelled");
    expect(record.pendingResume).toBeUndefined();
    await expect(engine.resumeRun(id)).rejects.toMatchObject({ code: "not-resumable" });
  });

  it("records an Eval that hits the limit as an error, since the Step's Output is already accepted", async () => {
    const yaml = `
name: Judged
steps:
  - id: a
    instruction: Work.
    model: ${model}
    evals:
      - { id: e, type: judge, rubric: r, model: ${model} }
`;
    const { record } = await start(
      [
        { text: "Done.", usage },
        { usage: { inputTokens: 5, outputTokens: 2 }, limit },
      ],
      yaml,
    );
    expect(record.status).toBe("succeeded");
    expect(record.scores.a).toMatchObject([{ id: "e", error: limit.reason, limited: true }]);
    expect(record.scores.a[0]).toMatchObject({ usage: { inputTokens: 5, outputTokens: 2 }, turns: 1 });
    expect(record.events).toContainEqual({
      type: "step-scored",
      step: "a",
      result: record.scores.a[0],
    });
    // The judge's tokens and Turn count towards the Step's Measure, even when it hit the limit.
    expect(record.measurements.steps.a).toMatchObject({ inputTokens: 15, outputTokens: 3, turns: 2 });
  });

  it("measures a judge that scores, on a subscription Provider", async () => {
    const yaml = `
name: Judged
steps:
  - id: a
    instruction: Work.
    model: ${model}
    evals:
      - { id: e, type: judge, rubric: r, model: ${model} }
`;
    const verdict = '{"score": 0.5, "reason": "ok"}';
    const { record } = await start(
      [
        { text: "Done.", usage },
        { text: verdict, usage: { inputTokens: 7, outputTokens: 4 } },
      ],
      yaml,
    );
    expect(record.scores.a).toMatchObject([{ id: "e", score: 0.5, reason: "ok" }]);
    expect(record.scores.a[0]).toMatchObject({ usage: { inputTokens: 7, outputTokens: 4 }, turns: 1 });
    expect(record.measurements.steps.a).toMatchObject({ inputTokens: 17, outputTokens: 5, turns: 2 });
    expect(record.measurements.total).toMatchObject({ inputTokens: 17, turns: 2 });
  });
});

describe("Resume", () => {
  it("is refused for an approval pause, an exhausted-attempts pause and a finished Run", async () => {
    const approval = `
name: Approval
steps:
  - { id: a, instruction: A., model: ${model} }
  - { id: b, instruction: B., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`;
    const first = await start([{ text: "A" }, { text: "B" }], approval);
    expect(first.record.status).toBe("paused");
    await expect(first.engine.resumeRun(first.id)).rejects.toMatchObject({ code: "not-resumable" });
    await (
      await first.engine.approveRun(first.id)
    ).done;
    await expect(first.engine.resumeRun(first.id)).rejects.toMatchObject({ code: "not-resumable" });
    await expect(first.engine.resumeRun("nope")).rejects.toMatchObject({ code: "unknown-run" });
    await first.engine.close();
    ws.cleanup();

    const exhausted = `
name: Stuck
steps:
  - { id: a, instruction: A., maxAttempts: 1, onExhausted: pause, model: ${model}, output: { type: json, schema: { type: object, properties: { n: { type: number } }, required: [n] } } }
  - { id: b, instruction: B., model: ${model} }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`;
    const second = await start([{ calls: [{ name: "extract", args: {} }] }], exhausted);
    expect(second.record.status).toBe("paused");
    await expect(second.engine.resumeRun(second.id)).rejects.toMatchObject({ code: "not-resumable" });
  });

  it("is offered over HTTP, once", async () => {
    const { engine, id } = await start([...hitInB, { text: "B done." }]);
    const app = createApp(engine);
    const post = (run: string) => app.request(`/api/runs/${run}/resume`, { method: "POST" });

    const both = await Promise.all([post(id), post(id)]);
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    await engine.idle();
    expect((await engine.getRun(id))?.status).toBe("succeeded");
    expect((await post(id)).status).toBe(409);
    expect((await post("nope")).status).toBe(404);
  });
});

describe("the Run view of a limit pause", () => {
  it("is paused until the Run is resumed", async () => {
    const { record } = await start(hitInB);
    const view = reduceRun(record.events);
    expect(view.phase).toBe("paused");
    expect(view.paused).toMatchObject({ limit: true, resetsAt: RESETS });
    expect(view.stepStatus.b).toBe("waiting");
    const resumed = reduceRun([...record.events, { type: "run-resumed", step: "b" }]);
    expect(resumed.phase).toBe("live");
    expect(resumed.stepStatus.b).toBe("running");
  });
});
