// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunTimeline } from "../../src/ui/run-timeline.js";
import { runTimeline, timelineGroups } from "../../src/ui/run-timeline-model.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = Date.parse("2026-01-01T10:00:00.000Z");
/** `s` seconds into the Run. */
const at = (s: number) => new Date(START + s * 1000).toISOString();
const run: RunEvent = { type: "run-started", at: at(0) };
const started = (step: string, s: number): RunEvent => ({ type: "step-started", step, at: at(s) });
const output = (step: string, s: number): RunEvent => ({ type: "step-output", step, output: "o", at: at(s) });
const approval = (step: string, s: number): RunEvent => ({
  type: "run-paused",
  kind: "approval",
  step,
  output: "o",
  reason: "r",
  at: at(s),
});
const decided = (step: string, decision: "approved" | "rejected", s: number): RunEvent => ({
  type: "approval-decided",
  step,
  decision,
  at: at(s),
});
const finished = (status: "succeeded" | "failed" | "cancelled", s: number): RunEvent => ({
  type: "run-finished",
  status,
  at: at(s),
});
const asked = (id: string, s: number): RunEvent => ({
  type: "question-asked",
  step: "a",
  attempt: 1,
  question: id,
  questionId: id,
  askedAt: at(s),
});
const answered = (
  id: string,
  s: number,
  waited: number,
  outcome: "answered" | "cancelled" | "refused" = "answered",
): RunEvent => ({
  type: "question-answered",
  step: "a",
  attempt: 1,
  question: id,
  questionId: id,
  askedAt: at(s),
  waitedMs: waited * 1000,
  outcome,
});

/** Each visit in seconds into the Run: "work 0-5", "wait 5-" while it goes on. */
const drawn = (...events: RunEvent[]) =>
  runTimeline(reduceRun(events))?.visits.map((v) => [
    v.key,
    v.status,
    ...v.parts.map((p) => {
      const secs = (ms: number) => (ms - START) / 1000;
      return `${p.kind} ${secs(p.start)}-${p.end === undefined ? "" : secs(p.end)}`;
    }),
  ]);

describe("a Run's timeline", () => {
  it("has each visit of a loop where it happened", () => {
    expect(
      drawn(
        run,
        started("a", 0),
        output("a", 5),
        started("b", 5),
        output("b", 7),
        started("a", 7),
        output("a", 9),
        finished("succeeded", 9),
      ),
    ).toEqual([
      ["a:1", "succeeded", "work 0-5"],
      ["b:1", "succeeded", "work 5-7"],
      ["a:2", "succeeded", "work 7-9"],
    ]);
  });

  it("is drawn the same with the times of Turns and tool calls", () => {
    const call = { type: "tool-call", step: "a", tool: "search", args: {}, result: "" } as const;
    expect(
      drawn(
        run,
        started("a", 0),
        { type: "turn", step: "a", turn: 1, at: at(1) },
        { ...call, startedAt: at(2), at: at(3) },
        { type: "turn-ended", step: "a", at: at(4) },
        output("a", 5),
        finished("succeeded", 6),
      ),
    ).toEqual([["a:1", "succeeded", "work 0-5"]]);
  });

  it("leaves the visit at work without an end", () => {
    expect(drawn(run, started("a", 1))).toEqual([["a:1", "running", "work 1-"]]);
  });

  it("waits at an approval, works again when it is rejected, and stops when it is given", () => {
    const paused = [run, started("a", 0), output("a", 2), approval("a", 2)];
    expect(drawn(...paused)).toEqual([["a:1", "waiting", "work 0-2", "wait 2-"]]);
    expect(
      drawn(
        ...paused,
        decided("a", "rejected", 10),
        output("a", 12),
        approval("a", 12),
        decided("a", "approved", 20),
        started("b", 20),
      ),
    ).toEqual([
      ["a:1", "succeeded", "work 0-2", "wait 2-10", "work 10-12", "wait 12-20"],
      ["b:1", "running", "work 20-"],
    ]);
  });

  it("waits until every question is answered, and not for one never put to the Operator", () => {
    expect(
      drawn(
        run,
        started("a", 0),
        answered("no", 1, 0, "refused"),
        asked("x", 2),
        asked("y", 3),
        answered("x", 2, 3),
        answered("y", 3, 5),
      ),
    ).toEqual([["a:1", "running", "work 0-2", "wait 2-8", "work 8-"]]);
  });

  it("ends where a Run is cancelled while it waits, with no work after it", () => {
    expect(
      drawn(run, started("a", 0), asked("x", 2), answered("x", 2, 3, "cancelled"), finished("cancelled", 6)),
    ).toEqual([["a:1", "stopped", "work 0-2", "wait 2-5"]]);
  });

  it("goes on after a limit, and shows the visit that failed the Run", () => {
    expect(
      drawn(
        run,
        started("a", 0),
        { type: "run-paused", kind: "limit", step: "a", reason: "r", at: at(3) },
        { type: "run-resumed", step: "a", at: at(9) },
        finished("failed", 11),
      ),
    ).toEqual([["a:1", "failed", "work 0-3", "wait 3-9", "work 9-11"]]);
  });

  it("is not there for a Run recorded before events had times", () => {
    expect(drawn({ type: "run-started" }, { type: "step-started", step: "a" })).toBeUndefined();
  });

  it("gives each part its share of the height, but cuts a long wait to a third of the work", () => {
    const shares = (waited: number) =>
      timelineGroups(
        runTimeline(
          reduceRun([
            run,
            started("a", 0),
            output("a", 30),
            approval("a", 30),
            decided("a", "approved", 30 + waited),
            started("b", 30 + waited),
            output("b", 60 + waited),
            finished("succeeded", 60 + waited),
          ]),
        )!,
        0,
      ).map((g) => g.rows.map((share) => Number(share.toFixed(3))));
    expect(shares(15)).toEqual([[0.4, 0.2], [0.4]]);
    expect(shares(50_000)).toEqual([[0.375, 0.25], [0.375]]);
  });
});

describe("the timeline of Parallel Paths", () => {
  const waits = (step: string, s: number): RunEvent => ({ ...approval(step, s), othersGoOn: true }) as RunEvent;
  const parallel = [run, started("a", 0), output("a", 2), started("b", 2), started("c", 2)];
  const groups = (now: number, ...events: RunEvent[]) =>
    timelineGroups(runTimeline(reduceRun(events))!, START + now * 1000).map((g) => ({
      rows: g.rows.map((share) => Number(share.toFixed(3))),
      visits: g.visits.map((v) => [v.visit.key, v.column, ...v.parts.map((p) => `${p.part.kind} ${p.from}-${p.to}`)]),
    }));

  it("lets visits overlap, each ending when its own Step does", () => {
    expect(
      drawn(...parallel, output("b", 5), started("b2", 5), output("c", 8), output("b2", 9), started("d", 9)),
    ).toEqual([
      ["a:1", "succeeded", "work 0-2"],
      ["b:1", "succeeded", "work 2-5"],
      ["c:1", "succeeded", "work 2-8"],
      ["b2:1", "succeeded", "work 5-9"],
      ["d:1", "running", "work 9-"],
    ]);
  });

  it("shows a decision that waits for the other paths apart from the wait for it", () => {
    const held = (decision: "approved" | "rejected"): RunEvent[] => [
      ...parallel,
      output("b", 4),
      waits("b", 4),
      { ...decided("b", decision, 6), held: true } as RunEvent,
      output("c", 10),
      { type: "decision-applied", step: "b", at: at(10) },
    ];
    expect(drawn(...held("approved"))![1]).toEqual(["b:1", "succeeded", "work 2-4", "wait 4-6", "held 6-10"]);
    expect(drawn(...held("rejected"))![1]).toEqual(["b:1", "running", "work 2-4", "wait 4-6", "held 6-10", "work 10-"]);
  });

  it("puts what overlaps side by side, a path's next Step under its last, and counts the time once", () => {
    expect(
      groups(10, ...parallel, output("b", 5), started("b2", 5), output("c", 8), output("b2", 9), started("d", 9)),
    ).toEqual([
      { rows: [0.2], visits: [["a:1", 0, "work 0-1"]] },
      {
        rows: [0.3, 0.3, 0.1],
        visits: [
          ["b:1", 0, "work 0-1"],
          ["c:1", 1, "work 0-2"],
          ["b2:1", 0, "work 1-3"],
        ],
      },
      { rows: [0.1], visits: [["d:1", 0, "work 0-1"]] },
    ]);
  });

  it("cuts a wait short only where nobody works", () => {
    const [, together] = groups(902, ...parallel, output("b", 4), waits("b", 4), output("c", 8), waits("c", 8));
    // 8 s of work, 4 of them beside b's wait, then both wait for a quarter of an hour.
    expect(together!.rows).toEqual([0.188, 0.375, 0.25]);
  });

  it("puts two that started since the clock last ticked beside each other", () => {
    expect(groups(1, ...parallel)[1]!.visits.map(([key, column]) => [key, column])).toEqual([
      ["b:1", 0],
      ["c:1", 1],
    ]);
  });
});

describe("the timeline in the Run details band", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.useFakeTimers({ now: START + 4000 });
    host = document.createElement("div");
    document.body.replaceChildren(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });
  const onPick = vi.fn();
  const show = (...events: RunEvent[]) =>
    act(() => root.render(createElement(RunTimeline, { model: reduceRun(events), onPick })));
  const visits = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));

  it("grows while a Step is at work, and stands still once the Run has finished", () => {
    show(run, started("a", 0));
    expect(visits()).toEqual(["a: worked 4 s"]);
    act(() => vi.advanceTimersByTime(3000));
    expect(visits()).toEqual(["a: worked 7 s"]);
    show(run, started("a", 0), output("a", 8), finished("succeeded", 8));
    act(() => vi.advanceTimersByTime(60_000));
    expect(visits()).toEqual(["a: worked 8 s"]);
    expect(host.textContent).toContain("0:08 finished");
  });

  it("says how long it waited, and which visit was picked", () => {
    show(
      run,
      started("a", 0),
      output("a", 1),
      started("a", 1),
      output("a", 2),
      approval("a", 2),
      decided("a", "approved", 4),
    );
    expect(visits()).toEqual(["a: worked 1 s", "a (visit 2): worked 1 s, waited for you 2 s"]);
    act(() => host.querySelectorAll("button")[1]!.click());
    expect(onPick).toHaveBeenCalledWith({ step: "a", key: "a:2" });
  });
});
