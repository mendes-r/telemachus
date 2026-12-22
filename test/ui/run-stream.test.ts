import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { followStream, reduceRun, type RunStream } from "../../src/ui/run-model.js";

const started: RunEvent = { type: "run-started" };
const a: RunEvent = { type: "step-started", step: "a" };
const says: RunEvent = { type: "activity", step: "a", text: "Hi" };
const thinks: RunEvent = { type: "reasoning", step: "a", text: "Hmm" };

const follow = (stream: RunStream | undefined, key: string, events: RunEvent[]) =>
  events.reduce((s, e) => followStream(s, key, e), stream)!;

describe("followStream", () => {
  it("keeps what is shown while a reopened stream replays it, then carries on", () => {
    const first = follow(undefined, "1", [started, a, says]);
    expect(follow(first, "2", [started]).events).toEqual([started, a, says]);
    expect(follow(first, "2", [started, a]).events).toEqual([started, a, says]);
    expect(follow(first, "2", [started, a, says, says]).events).toEqual([started, a, says, says]);
  });

  const thought = (text: string): RunEvent => ({ ...thinks, text }) as RunEvent;

  it("keeps reasoning at its place, as one event for each stretch", () => {
    expect(follow(undefined, "1", [a, thought("Hm"), thought("m."), says, thinks]).events).toEqual([
      a,
      thought("Hmm."),
      says,
      thinks,
    ]);
    // An empty text ends a stretch: what follows is another.
    expect(follow(undefined, "1", [a, thinks, thought(""), thinks]).events).toEqual([a, thinks, thought(""), thinks]);
  });

  it("puts reasoning back at its place when a reopened stream replays without it", () => {
    const paused: RunEvent = { type: "run-paused", step: "a", reason: "Waiting" };
    const resumed: RunEvent = { type: "run-resumed" } as RunEvent;
    const shown = [started, a, thought("one"), says, thought("two"), thought(""), paused];
    const first = follow(undefined, "1", shown);
    for (const n of [1, 2, 3]) expect(follow(first, "2", [started, a, says].slice(0, n)).events).toEqual(shown);
    const second = follow(first, "2", [started, a, says, paused, resumed, thought("three")]);
    expect(second.events).toEqual([...shown, resumed, thought("three")]);
    // And again, for the next action.
    const third = follow(second, "3", [started, a, says, paused, resumed, says]);
    expect(third.events).toEqual([...shown, resumed, thought("three"), says]);
  });
});

describe("a Step the Operator rejected", () => {
  it("is not done any more, so a Run that fails there shows it as failed", () => {
    const model = reduceRun([
      a,
      { type: "step-output", step: "a", output: "v1" },
      { type: "approval-decided", step: "a", decision: "rejected", comment: "No" },
      { type: "run-finished", status: "failed" },
    ]);
    expect(model.visits[0].state).toBe("stopped");
    expect(model.stepStatus).toEqual({ a: "failed" });
  });
});
