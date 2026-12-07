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

  it("does not wait for reasoning to be replayed, and drops it once something else happens", () => {
    const first = follow(undefined, "1", [a, thinks]);
    expect(first.events).toEqual([a, thinks]);
    expect(follow(first, "2", [a]).events).toEqual([a]);
    expect(follow(first, "1", [says]).events).toEqual([a, says]);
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
