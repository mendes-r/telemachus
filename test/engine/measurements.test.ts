import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type RunEvent } from "../../src/engine/index.js";
import { emptyMeasure, measurementsOf, visitMeasurements, type Measure } from "../../src/engine/measurements.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const WORKFLOW = `
name: Summarise
steps:
  - id: write
    instruction: Write a short summary.
    model: { name: test-model }
`;

async function setup() {
  ws = createFixtureWorkspace({ ".telemachus/workflows/summarise.yaml": WORKFLOW });
  const model = new ScriptedChatModel([
    new AIMessage({
      content: "The summary.",
      usage_metadata: { input_tokens: 1000, output_tokens: 500, total_tokens: 1500 },
    }),
  ]);
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
    pricing: { "test-model": { inputPerMTok: 3, outputPerMTok: 15 } },
  });
}

it("stores tokens, cost, latency and attempts per Step and summed per Run", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;

  const step = record.measurements.steps.write;
  expect(step).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1, turns: 1 });
  expect(step.costUsd).toBeCloseTo(0.0105, 6); // 1000*3/1e6 + 500*15/1e6
  expect(step.latencyMs).toBeGreaterThanOrEqual(0);
  expect(record.measurements.total).toMatchObject({ inputTokens: 1000, outputTokens: 500, attempts: 1 });
  expect(record.measurements.total.costUsd).toBeCloseTo(0.0105, 6);

  const stored = await engine.getRun(record.id);
  expect(stored?.measurements).toEqual(record.measurements);
});

it("reads Run records written before Turns were measured as 0 Turns", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;
  const file = join(ws.dir, ".telemachus/runs", `${record.id}.json`);
  writeFileSync(
    file,
    JSON.stringify(record, (key, value) => (key === "turns" || key === "estimatedCostUsd" ? undefined : value)),
  );

  const stored = await engine.getRun(record.id);
  expect(stored?.measurements.steps.write.turns).toBe(0);
  expect(stored?.measurements.total.turns).toBe(0);
  expect(stored?.measurements.total.estimatedCostUsd).toBe(0);
  expect(stored?.events.find((e) => e.type === "step-measured")).toMatchObject({ measure: { turns: 0 } });
  const { runs } = await engine.performance();
  expect(runs[0].total.turns).toBe(0);
  expect(runs[0].steps.write.turns).toBe(0);
});

it("reads Run records written before Operator Questions were measured as 0 questions and 0 ms waited", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;
  const file = join(ws.dir, ".telemachus/runs", `${record.id}.json`);
  writeFileSync(
    file,
    JSON.stringify(record, (key, value) => (key === "questions" || key === "waitedMs" ? undefined : value)),
  );
  const stored = await engine.getRun(record.id);
  expect(stored?.measurements.steps.write).toMatchObject({ questions: 0, waitedMs: 0 });
  expect(stored?.measurements.total).toMatchObject({ questions: 0, waitedMs: 0 });
  expect(stored?.events.find((e) => e.type === "step-measured")).toMatchObject({
    measure: { questions: 0, waitedMs: 0 },
  });
  const { runs, workflows } = await engine.performance();
  expect(runs[0].total.questions).toBe(0);
  expect(workflows[0].versions[0].mean.waitedMs).toBe(0);
});

describe("measurementsOf", () => {
  const one = (turns: number): Measure => ({ ...emptyMeasure(), turns, attempts: 1, visits: 1 });
  const measured = (step: string, turns: number, partial = false): RunEvent => ({
    type: "step-measured",
    step,
    measure: one(turns),
    ...(partial ? { partial: true } : {}),
  });
  const decided = (decision: "approved" | "rejected"): RunEvent => ({ type: "approval-decided", step: "a", decision });
  const started = (step: string): RunEvent => ({ type: "step-started", step });

  it("adds up a Step's Visits", () => {
    const m = measurementsOf([
      started("a"),
      measured("a", 2),
      started("b"),
      measured("b", 1),
      started("a"),
      measured("a", 3),
    ]);
    expect(m.steps.a).toMatchObject({ turns: 5, visits: 2, attempts: 2 });
    expect(m.total).toMatchObject({ turns: 6, visits: 3 });
  });

  it("lets a measurement taken at a resumable pause give way to the one that continues it", () => {
    const m = measurementsOf([
      started("a"),
      measured("a", 2, true),
      { type: "run-resumed", step: "a" },
      measured("a", 3),
    ]);
    expect(m.steps.a).toMatchObject({ turns: 3, visits: 1 });
  });

  it("keeps a rejected approval's retry in the same Visit; a Step reached again by a loop is a new one", () => {
    const visit = [started("a"), measured("a", 1), decided("rejected"), measured("a", 2), decided("approved")];
    expect(visitMeasurements(visit)).toHaveLength(1);
    expect(measurementsOf([...visit, started("a"), measured("a", 4)]).steps.a).toMatchObject({ turns: 6, visits: 2 });
  });

  it("counts a measurement saved before Visits were counted as one Visit", () => {
    const { visits: _v, ...old } = one(2);
    const m = measurementsOf([started("a"), { type: "step-measured", step: "a", measure: old as Measure }]);
    expect(m.steps.a.visits).toBe(1);
  });
});

it("recomputes an earlier record's figures from its events, so every Visit of a looped Step counts", async () => {
  const engine = await setup();
  const record = await (await engine.startRun("summarise", {})).done;
  const visit = record.events.find((e) => e.type === "step-measured")!;
  const { visits: _v, ...old } = (visit as Extract<RunEvent, { type: "step-measured" }>).measure;
  // As an earlier Telemachus saved a Step visited twice: both measurements, but only the last one in the figures.
  const again: RunEvent[] = [{ type: "step-started", step: "write" }, { ...visit, measure: old } as RunEvent];
  const events = record.events.flatMap((e) => (e === visit ? [{ ...e, measure: old }, ...again] : [e]));
  const file = join(ws.dir, ".telemachus/runs", `${record.id}.json`);
  writeFileSync(file, JSON.stringify({ ...record, events, measurements: { steps: { write: old }, total: old } }));

  const stored = await engine.getRun(record.id);
  expect(stored?.measurements.steps.write).toMatchObject({ inputTokens: 2000, turns: 2, visits: 2 });
  expect(stored?.measurements.total).toMatchObject({ inputTokens: 2000, turns: 2, visits: 2 });
  expect((await engine.performance()).runs[0].total.turns).toBe(2);
});

it("measures a Step that fails the Run, though it never finished", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/summarise.yaml": WORKFLOW });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    // A scripted model with no replies left throws when it is called.
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  const record = await (await engine.startRun("summarise", {})).done;

  expect(record.status).toBe("failed");
  expect(record.events.find((e) => e.type === "step-measured")).toMatchObject({ step: "write", failed: true });
  expect(record.measurements.steps.write).toMatchObject({ attempts: 1, visits: 1 });
  const { runs, workflows } = await engine.performance();
  expect(runs[0].steps.write).toMatchObject({ attempts: 1, visits: 1 });
  // A failed Run stays out of the comparison between Workflow Versions.
  expect(workflows).toEqual([]);
});
