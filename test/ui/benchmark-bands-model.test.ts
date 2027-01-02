import { describe, expect, it } from "vitest";
import type { MeasurementRecord, StoredComparison } from "../../src/engine/index.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import {
  changedSteps,
  comparisonHighlights,
  comparisonTitle,
  measurementLabel,
  measurementsOfWorkflow,
  measurementTimeline,
} from "../../src/ui/benchmark-bands-model.js";

const run = (id: string, workflowId: string, startedAt: string, version?: string) =>
  ({ id, benchmark: "b", startedAt, measured: { workflowId, ...(version ? { version } : {}) } }) as MeasurementRecord;

const step = (id: string, instruction = "do it") => ({ id, instruction }) as Workflow["steps"][number];
const wf = (...steps: Workflow["steps"]) => ({ name: "w", steps, transitions: [] }) as unknown as Workflow;

describe("Measurements band", () => {
  it("lists the open Workflow's Measurements newest first, tagging those that match no commit as drafts", () => {
    const rows = measurementsOfWorkflow(
      [
        run("old", "a", "2026-01-01T00:00:00Z", "abc1234def"),
        run("other", "b", "2026-01-03T00:00:00Z"),
        run("new", "a", "2026-01-02T00:00:00Z"),
      ],
      "a",
    );
    expect(rows.map((r) => [r.measurement.id, r.draft])).toEqual([
      ["new", true],
      ["old", false],
    ]);
  });
});

const done = (r: MeasurementRecord) => ({ ...r, status: "finished" }) as MeasurementRecord;
const comparison = (id: string, baseline: string, candidate: string, workflowId = "a") =>
  ({
    id,
    baseline: { id: baseline, workflowId },
    candidate: { id: candidate, workflowId },
  }) as StoredComparison;

describe("the Measurements band's timeline", () => {
  const runs = [
    done(run("r3", "a", "2026-01-03T00:00:00Z", "ccc1234")),
    { ...run("r2", "a", "2026-01-02T00:00:00Z"), status: "failed" } as MeasurementRecord,
    done(run("r1", "a", "2026-01-01T00:00:00Z", "aaa1234")),
  ];

  it("puts a Comparison of two neighbouring Measurements between them, and offers to compare the others", () => {
    const rows = measurementTimeline(runs, [comparison("c", "r1", "r3")], "a");
    expect(rows.rows.map((r) => [r.measurement.id, r.next?.comparison?.id, r.next?.comparable])).toEqual([
      ["r3", undefined, false],
      ["r2", undefined, false],
      ["r1", undefined, undefined],
    ]);
    expect(rows.others.map((c) => c.id)).toEqual(["c"]);
  });

  it("shows a Comparison between the two it compared when they are next to each other", () => {
    const finished = [runs[0]!, runs[2]!];
    const rows = measurementTimeline(finished, [comparison("c", "r1", "r3"), comparison("x", "z1", "z2", "b")], "a");
    expect(rows.rows[0]!.next).toEqual({
      older: finished[1],
      comparison: expect.objectContaining({ id: "c" }),
      comparable: true,
    });
    // Another Workflow's Comparison is not this Workflow's history.
    expect(rows.others).toEqual([]);
  });

  it("offers no Comparison with a Measurement made only to collect results to label", () => {
    const toLabel = { ...runs[2]!, collectingLabels: true } as MeasurementRecord;
    const rows = measurementTimeline([runs[0]!, toLabel], [], "a");
    expect(rows.rows[0]!.next?.comparable).toBe(false);
  });

  it("names a Measurement by the commit it measured, or as a draft", () => {
    expect(measurementLabel(runs[0]!)).toBe("at ccc1234");
    expect(measurementLabel(runs[1]!)).toBe("draft");
  });
});

describe("changed Steps", () => {
  it("marks, on each side, the Steps that differ or are on that side only", () => {
    const left = wf(step("a"), step("b", "old"), step("gone"));
    const right = wf(step("a"), step("b", "new"), step("added"));
    expect(changedSteps(left, right)).toEqual({ left: ["b", "gone"], right: ["b", "added"] });
  });
});

const ref = (workflowId: string) => ({ id: workflowId, workflowId, setup: "h", startedAt: "" });
const comparisonOf = (a: string, b: string) =>
  ({ benchmark: "b", baseline: ref(a), candidate: ref(b) }) as StoredComparison;

describe("Comparison highlights", () => {
  it("appear only for two Setups of the same Workflow", () => {
    const left = wf(step("a", "x"));
    const right = wf(step("a", "y"));
    expect(comparisonHighlights(comparisonOf("w", "w"), left, right)).toEqual({ left: ["a"], right: ["a"] });
    expect(comparisonHighlights(comparisonOf("w", "v"), left, right)).toBeUndefined();
  });
});

describe("Comparison title", () => {
  it("names the Benchmark and both Setups", () => {
    const c = comparisonOf("w", "w");
    c.baseline.version = "abcdef0123";
    expect(comparisonTitle(c)).toBe("b: w at abcdef0 against w at draft");
  });
});
