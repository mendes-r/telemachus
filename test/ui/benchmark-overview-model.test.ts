import { describe, expect, it } from "vitest";
import type { MeasurementRecord, TrialRecord } from "../../src/engine/index.js";
import {
  attentionOf,
  freshnessOf,
  latestOf,
  previousOf,
  summaryLine,
  summaryOf,
} from "../../src/ui/benchmark-overview-model.js";

const trial = (caseId: string, grade?: number, costUsd = 0): TrialRecord =>
  ({
    case: caseId,
    number: 1,
    status: grade === undefined ? "ungraded" : "graded",
    ...(grade === undefined ? {} : { grade }),
    measurements: { steps: {}, total: { costUsd } },
  }) as unknown as TrialRecord;

const run = (over: Partial<MeasurementRecord> & { id: string }): MeasurementRecord =>
  ({
    benchmark: "b",
    status: "finished",
    startedAt: "2026-01-01T00:00:00Z",
    k: 1,
    trials: [],
    measured: { workflowId: "w", setup: "h1" },
    ...over,
  }) as MeasurementRecord;

describe("a Measurement's summary", () => {
  it("gives the mean grade of its graded Trials, what they cost and how long it took", () => {
    const measured = run({
      id: "r",
      startedAt: "2026-01-01T00:00:00Z",
      finishedAt: "2026-01-01T00:14:00Z",
      trials: [trial("a", 1, 0.5), trial("a", 0, 0.25), trial("b", 1, 0.25), trial("b")],
    });
    expect(summaryOf(measured)).toMatchObject({ meanGrade: 2 / 3, graded: 3, trials: 4 });
    expect(summaryLine(measured)).toBe("Mean grade 67% over 3 graded Trials of 4 · $1.00 · 14 min 0 s");
  });

  it("says when nothing is graded yet", () => {
    expect(summaryLine(run({ id: "r", status: "running", trials: [] }))).toBe("No Trial graded yet");
  });
});

describe("what to read first in a report", () => {
  it("names the Cases every Trial passed, and those every Trial failed", () => {
    const r = run({ id: "r", suspect: ["c"], trials: [trial("a", 1), trial("b", 1), trial("c", 0)] });
    expect(attentionOf(r)).toEqual([
      "Every Trial failed c: check those Benchmark Cases before blaming the Workflow.",
      "Every Trial passed a and b, so those Benchmark Cases can't tell a better Workflow from a worse one. Add harder ones.",
    ]);
  });

  it("says plainly when every Case was passed by every Trial", () => {
    const r = run({ id: "r", trials: [trial("a", 1), trial("b", 1)] });
    expect(attentionOf(r)).toEqual([
      "Every Trial passed every Benchmark Case, so this Benchmark can't tell a better Workflow from a worse one. Add harder Benchmark Cases.",
    ]);
  });
});

describe("the newest Measurements of a Workflow on a Benchmark", () => {
  const runs = [
    run({ id: "old", startedAt: "2026-01-01T00:00:00Z" }),
    run({ id: "new", startedAt: "2026-01-03T00:00:00Z" }),
    run({ id: "other", startedAt: "2026-01-04T00:00:00Z", benchmark: "c" }),
    run({ id: "else", startedAt: "2026-01-05T00:00:00Z", measured: { workflowId: "v", setup: "x" } as never }),
    run({ id: "going", startedAt: "2026-01-02T00:00:00Z", status: "running" }),
  ];

  it("finds the newest, and the finished one before it to compare with", () => {
    expect(latestOf(runs, "w", "b")?.id).toBe("new");
    expect(previousOf(runs, runs[1]!)?.id).toBe("old");
    expect(previousOf(runs, runs[0]!)).toBeUndefined();
    // One made only to collect results to label keeps no summary to compare.
    const labelling = (id: string) => runs.map((r) => (r.id === id ? { ...r, collectingLabels: true } : r));
    expect(previousOf(labelling("old"), runs[1]!)?.id).not.toBe("old");
    expect(previousOf(labelling(runs[1]!.id), labelling(runs[1]!.id)[1]!)).toBeUndefined();
    expect(latestOf(runs, "w", "none")).toBeUndefined();
  });
});

describe("whether the Workflow is measured as it is now", () => {
  const latest = run({ id: "r", measured: { workflowId: "w", setup: "h1" } as never });
  it("compares the measured Setup with the working copy's, unsaved edits first", () => {
    expect(freshnessOf(undefined, "h1", false)).toEqual({ fresh: "unmeasured", label: "Not measured yet" });
    expect(freshnessOf(latest, "h1", false)).toEqual({ fresh: "current", label: "Measured as it is now" });
    expect(freshnessOf(latest, "h2", false)).toEqual({ fresh: "changed", label: "Changed since it was measured" });
    expect(freshnessOf(latest, "h1", true).fresh).toBe("unsaved");
    expect(freshnessOf({ ...latest, status: "running" }, "h1", false).label).toBe("Being measured");
    expect(freshnessOf(latest, undefined, false).fresh).toBe("unknown");
  });
});
