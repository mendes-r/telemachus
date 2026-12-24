import { describe, expect, it } from "vitest";
import { emptyMeasure, emptyMeasurements } from "../../src/engine/measurements.js";
import type { RunEvent, RunRecord } from "../../src/engine/index.js";
import { eventPart, eventsPage, MAX_SUMMARY, runSummary } from "../../src/engine/run-summary.js";
import { examineRun } from "../../src/engine/run-times.js";

const s = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
const record = (events: RunEvent[], more: Partial<RunRecord> = {}): RunRecord => ({
  id: "r",
  workflowId: "w",
  workflowName: "W",
  inputs: {},
  status: "succeeded",
  startedAt: s(0),
  outputs: {},
  measurements: emptyMeasurements(),
  events,
  approvals: [],
  questions: [],
  ...more,
});
const summary = (r: RunRecord) => runSummary(r, examineRun(r.events));
const call = (from: number, to: number, args: unknown, result: string, more = {}): RunEvent => ({
  type: "tool-call",
  step: "a",
  tool: "run_command",
  args,
  result,
  startedAt: s(from),
  at: s(to),
  ...more,
});
const visit = (...inside: RunEvent[]): RunEvent[] => [
  { type: "run-started", at: s(0) },
  { type: "step-started", step: "a", at: s(0) },
  { type: "turn", step: "a", turn: 1, at: s(1) },
  ...inside,
  { type: "turn-ended", step: "a", at: s(1000) },
  { type: "step-output", step: "a", output: "The branch is pushed.", at: s(1000) },
  {
    type: "step-measured",
    step: "a",
    measure: { ...emptyMeasure(), inputTokens: 1_200_000, outputTokens: 9000, turns: 1, attempts: 1, visits: 1 },
  },
  { type: "run-finished", status: "succeeded", at: s(1000) },
];

describe("the summary of a Run", () => {
  it("says what each visit took and names its calls by their event", () => {
    const text = summary(
      record(visit(call(1, 121, { command: "npm run check" }, "Killed", { failed: true })), {
        inputs: { ticket: "Fix it" },
        models: { a: { profile: "fast", provider: "claude-code", model: "sonnet" } },
      }),
    );
    expect(text).toContain("ticket: Fix it");
    expect(text).toContain('Visit 1 of Step "a" (events 1 to 6)');
    expect(text).toContain("fast (claude-code, sonnet)");
    expect(text).toContain("16m 40s in all: starting 1s, model 14m 39s, tools 2m, Operator 0s");
    expect(text).toContain("1,200,000 tokens in");
    expect(text).toContain('event 3: run_command, 2m, failed, result 6 characters, {"command":"npm run check"}');
    expect(text).toContain("Output (event 5, 21 characters): The branch is pushed.");
  });

  it("stays small for a huge result, and lets it be read in parts", () => {
    const events = visit(call(1, 2, { command: "cat big" }, `${"x".repeat(779_000)}END`));
    const text = summary(record(events));
    expect(text.length).toBeLessThan(5000);
    expect(text).toContain("result 779,003 characters");
    const part = eventPart(events, 3, { offset: 778_900, limit: 1000 });
    expect(part).toContain("END");
    expect(part.length).toBeLessThan(1500);
    expect(eventPart(events, 3, {})).toContain("offset 8000");
    // However much is asked for.
    expect(eventPart(events, 3, { limit: 1e9 }).length).toBeLessThan(21_000);
    expect(eventPart(events, 99, {})).toMatch(/no event 99/i);
  });

  it("is bounded whatever the record holds", () => {
    const long = "y".repeat(50_000);
    const events: RunEvent[] = [{ type: "run-started", at: s(0) }];
    for (let v = 0; v < 150; v++) {
      const step = `${long}${v % 7}`;
      events.push({ type: "step-started", step, at: s(v * 100) }, { type: "turn", step, turn: 1, at: s(v * 100) });
      for (let i = 0; i < 40; i++)
        events.push({ ...call(v * 100, v * 100 + 50, { long }, long), step, tool: `${long}${i}` } as RunEvent);
      events.push(
        {
          type: "question-answered",
          step,
          attempt: 1,
          question: long,
          answer: long,
          outcome: "answered",
          askedAt: s(1),
          waitedMs: 5,
        },
        { type: "attempt-failed", step, attempt: 1, maxAttempts: 3, errors: Array(50).fill(long), output: long },
        { type: "approval-decided", step, decision: "rejected", comment: long },
        { type: "step-output", step, output: long, at: s(v * 100 + 99) },
      );
    }
    events.push({ type: "run-finished", status: "failed", error: long, at: s(20_000) });
    const inputs = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${long}${i}`, long]));
    const text = summary(record(events, { inputs, error: long, status: "failed", workflowName: long }));
    expect(text.length).toBeLessThanOrEqual(MAX_SUMMARY + 200);
    expect(text).toContain("of 50,000 characters");
    // Every visit is there, though not each in full.
    expect(text).toContain("150 visits");
    expect(eventsPage(events, { limit: 1e9 }).length).toBeLessThan(60_000);
  });

  it("does not list what the model wrote piece by piece", () => {
    const pieces = Array.from({ length: 500 }, (_, i): RunEvent => ({ type: "activity", step: "a", text: `w${i} ` }));
    const events = visit(...pieces);
    expect(summary(record(events))).not.toContain("w250");
    const page = eventsPage(events, {});
    expect(page).toContain("events 3 to 502: text the model wrote");
    expect(page).not.toContain("w250");
    // Any of them stands for the whole text.
    expect(eventPart(events, 200, {})).toContain("w0 w1 w2");
  });

  it("says when times are missing instead of guessing them", () => {
    const text = summary(
      record([
        { type: "run-started", at: s(0) },
        { type: "step-started", step: "a", at: s(0) },
        { type: "turn", step: "a", turn: 1 },
        { type: "tool-call", step: "a", tool: "search", args: {}, result: "x" },
        { type: "step-output", step: "a", output: "o", at: s(9) },
        { type: "run-finished", status: "succeeded", at: s(9) },
      ]),
    );
    expect(text).toContain("no times for its Turns and tool calls");
    expect(text).toContain("search, time not recorded");
    expect(text).not.toContain("model 0s");
  });
});

describe("the list of events", () => {
  const events = visit(...Array.from({ length: 300 }, (_, i) => call(i, i + 1, { command: `sleep ${i}` }, "")));

  it("gives a page at a time, under the same indexes", () => {
    const page = eventsPage(events, { from: 100, limit: 3 });
    expect(page.split("\n").filter((l) => l.startsWith("event "))).toEqual([
      expect.stringContaining('event 100: tool-call of "a", run_command, 1s'),
      expect.stringContaining("event 101:"),
      expect.stringContaining("event 102:"),
    ]);
    expect(page).toContain("from 103");
    expect(events[100]).toMatchObject({ args: { command: "sleep 97" } });
  });

  it("can be narrowed to those that contain a text", () => {
    const page = eventsPage(events, { containing: "SLEEP 29" });
    expect(page.split("\n").filter((l) => l.startsWith("event "))).toHaveLength(11);
    expect(eventsPage(events, { containing: "nowhere" })).toMatch(/no events/i);
  });
});
