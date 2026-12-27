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
    expect(text.length).toBeLessThanOrEqual(MAX_SUMMARY);
    expect(text).toContain("of 50,000 characters");
    // Every visit is there, though not each in full.
    expect(text).toContain("150 visits");
    const page = eventsPage(events, { limit: 1e9 });
    expect(page.length).toBeLessThan(20_500);
    const [, next] = /go on from (\d+)/.exec(page)!;
    expect(page).toContain(`event ${Number(next) - 1}: `);
    expect(eventsPage(events, { from: Number(next) })).toContain(`event ${next}: `);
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

describe("a visit whose time can't be split", () => {
  const measured = (latencyMs: number, more = {}): RunEvent => ({
    type: "step-measured",
    step: "a",
    measure: { ...emptyMeasure(), latencyMs, inputTokens: 5000, outputTokens: 40, turns: 3, attempts: 1, ...more },
  });
  const untimed = (command: string, result = ""): RunEvent => ({
    type: "tool-call",
    step: "a",
    tool: "run_command",
    args: { command },
    result,
  });

  it("gives the working time it measured, says what that covers, and that only the split is not known", () => {
    const text = summary(
      record([
        { type: "run-started" },
        { type: "step-started", step: "a" },
        { type: "turn", step: "a", turn: 1 },
        untimed("sleep 60"),
        { type: "step-output", step: "a", output: "o" },
        measured(1_047_000, { waitedMs: 60_000 }),
        { type: "run-finished", status: "succeeded" },
      ]),
    );
    const time = text.split("\n").find((l) => l.startsWith("Time: "));
    expect(time).toContain("17m 27s of work measured");
    expect(time).toMatch(/model and.* tools.*without.*Operator.*1m/);
    expect(time).toContain("how it splits is not recorded");
  });

  it("gives it beside the parts that are known, and says which attempts it leaves out", () => {
    const text = summary(
      record([
        { type: "run-started" },
        { type: "step-started", step: "a" },
        { type: "turn", step: "a", turn: 1 },
        untimed("sleep 60"),
        { type: "step-output", step: "a", output: "o" },
        measured(1_047_000), // 5
        { type: "run-paused", kind: "approval", step: "a", reason: "r", output: "o", at: s(0) },
        { type: "approval-decided", step: "a", decision: "rejected", comment: "no", at: s(10) }, // 7
        { type: "turn", step: "a", turn: 1, at: s(11) },
        call(12, 15, {}, ""),
        { type: "run-finished", status: "failed", foundStopped: true, at: s(9000) },
      ]),
    );
    const time = text.split("\n").find((l) => l.startsWith("Time: "));
    expect(time).toContain("17m 27s of work measured");
    expect(time).toContain("up to event 5");
    expect(time).toContain("tools 3s");
    expect(text).toMatch(/Measured: 5,000 tokens in.*from event 8 on.*not recorded/);
  });

  it("names the calls that failed, however short, and still those that took longest", () => {
    const failing = (i: number) => call(i, i, { command: `fails ${i}` }, "", { failed: true });
    const long = Array.from({ length: 40 }, (_, i) => call(i, i + 9, { command: `long ${i}` }, "x".repeat(90)));
    const one = summary(record(visit(...long, failing(41))));
    expect(one).toContain("fails 41");
    expect(one).toMatch(/calls that failed, took longest or returned most/);
    const many = summary(record(visit(...long, ...Array.from({ length: 40 }, (_, i) => failing(50 + i)))));
    expect(many).toContain("long ");
  });

  it("names the calls it leaves out when nothing tells which of them took long", () => {
    const calls = Array.from({ length: 50 }, (_, i) => untimed(`echo ${i}`, i === 20 ? "long result" : ""));
    const text = summary(
      record([
        { type: "run-started" },
        { type: "step-started", step: "a" },
        ...calls, // 2 to 51
        measured(9000),
        { type: "run-finished", status: "succeeded" },
      ]),
    );
    expect(text).toContain("echo 20");
    expect(text).not.toContain("took longest");
    const named = [...text.matchAll(/^- event (\d+): run_command/gm)].map((m) => Number(m[1]));
    const leftOut = text.split("\n").find((l) => l.startsWith("Left out"))!;
    const found = [...leftOut.matchAll(/(\d+)(?: to (\d+))?/g)].flatMap(([, from, to]) =>
      Array.from({ length: Number(to ?? from) - Number(from) + 1 }, (_, i) => Number(from) + i),
    );
    expect([...named, ...found].sort((a, b) => a - b)).toEqual(calls.map((_, i) => i + 2));
  });
});

describe("a Run too long to tell in full", () => {
  it("keeps a line with its figures for every visit, and tells the last and the failed ones in detail", () => {
    const long = "z".repeat(3000);
    const loop = (visits: number) => {
      const events: RunEvent[] = [{ type: "run-started", at: s(0) }];
      for (let v = 0; v < visits; v++) {
        const from = v * 1000;
        const step = v % 2 ? "review" : "implement";
        const last = v === visits - 1;
        events.push({ type: "step-started", step, at: s(from) }, { type: "turn", step, turn: 1, at: s(from) });
        for (let i = 0; i < 30; i++)
          events.push({ ...call(from + i, from + i + 1, { long }, long, { tool: `t${i}` }), step } as RunEvent);
        if (v === 3)
          events.push({
            type: "attempt-failed",
            step,
            attempt: 1,
            maxAttempts: 3,
            errors: ["BADLY SHAPED"],
            output: "",
          });
        if (last)
          events.push({ ...call(from + 40, from + 41, "THE LAST THING", "x", { failed: true }), step } as RunEvent);
        else events.push({ type: "step-output", step, output: `${long}`, at: s(from + 900 - v) });
        const measure = { ...emptyMeasure(), latencyMs: (900 - v) * 1000, inputTokens: 10_000 + v, attempts: 1 };
        events.push({ type: "step-measured", step, measure, ...(last ? { failed: true as const } : {}) });
      }
      events.push({ type: "run-finished", status: "failed", error: "It broke", at: s(visits * 1000) });
      return summary(record(events, { status: "failed", error: "It broke" }));
    };
    for (const visits of [40, 90, 200]) {
      const text = loop(visits);
      expect(text.length).toBeLessThanOrEqual(MAX_SUMMARY);
      for (let v = 0; v < visits; v++) {
        const name = `Visit ${(v >> 1) + 1} of Step "${v % 2 ? "review" : "implement"}"`;
        const at = text.indexOf(name);
        expect(at, name).toBeGreaterThan(-1);
        expect(text.slice(at, at + 600), name).toContain(`${(10_000 + v).toLocaleString("en-US")} tokens in`);
      }
      expect(text).toContain("THE LAST THING");
      expect(text).toContain("It gave no Output.");
      expect(text).toContain("BADLY SHAPED");
    }
    // Beyond what fits, it says how many are missing, and still tells the end.
    const text = loop(3000);
    expect(text.length).toBeLessThanOrEqual(MAX_SUMMARY);
    expect(text).toMatch(/And [\d,]+ more visits.*list_events/);
    expect(text).toContain("THE LAST THING");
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

describe("Visits that overlap", () => {
  const of = (step: string, ...events: RunEvent[]) => events.map((e) => ({ ...e, step }) as RunEvent);
  const measured = (more = {}): RunEvent => ({ type: "step-measured", step: "", measure: emptyMeasure(), ...more });
  const text = summary(
    record(
      [
        ...of("b", { type: "step-started", step: "", at: s(0) }),
        ...of("c", { type: "step-started", step: "", at: s(0) }),
        ...of("b", { type: "turn", step: "", turn: 1, at: s(0) }, call(1, 2, "FROM B", "")),
        ...of("c", { type: "turn", step: "", turn: 1, at: s(0) }, call(1, 3, "FROM C", "")),
        ...of("b", measured({ failed: true, at: s(9) })),
        ...of("c", measured({ stopped: true, at: s(9) })),
        { type: "run-finished", status: "failed", error: "model down", at: s(9) },
      ],
      { status: "failed" },
    ),
  );
  const [, b, c] = text.split(/^## /m);

  it("are told each by its own events", () => {
    expect(b).toContain('Visit 1 of Step "b" (events 0 to 6; not all of them its own)');
    expect(b).toContain("FROM B");
    expect(b).not.toContain("FROM C");
    expect(c).toContain("FROM C");
    expect(c).not.toContain("FROM B");
  });

  it("say which of them only ended because another failed the Run", () => {
    expect(b).not.toContain("was stopped");
    expect(c).toContain("was stopped");
  });
});
