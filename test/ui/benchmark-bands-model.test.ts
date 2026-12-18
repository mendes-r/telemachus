import { describe, expect, it } from "vitest";
import type { BenchmarkRunRecord, StoredComparison } from "../../src/engine/index.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import {
  changedSteps,
  comparisonHighlights,
  comparisonTitle,
  runsOfWorkflow,
} from "../../src/ui/benchmark-bands-model.js";

const run = (id: string, workflowId: string, startedAt: string, version?: string) =>
  ({ id, benchmark: "b", startedAt, measured: { workflowId, ...(version ? { version } : {}) } }) as BenchmarkRunRecord;

const step = (id: string, instruction = "do it") => ({ id, instruction }) as Workflow["steps"][number];
const wf = (...steps: Workflow["steps"]) => ({ name: "w", steps, transitions: [] }) as unknown as Workflow;

describe("Benchmark Runs band", () => {
  it("lists the open Workflow's Benchmark Runs newest first, tagging those that match no commit as drafts", () => {
    const rows = runsOfWorkflow(
      [
        run("old", "a", "2026-01-01T00:00:00Z", "abc1234def"),
        run("other", "b", "2026-01-03T00:00:00Z"),
        run("new", "a", "2026-01-02T00:00:00Z"),
        {
          id: "legacy",
          benchmark: "b",
          startedAt: "2026-01-04T00:00:00Z",
          baseline: { workflowId: "a" },
        } as BenchmarkRunRecord,
      ],
      "a",
    );
    expect(rows.map((r) => [r.run.id, r.draft])).toEqual([
      ["new", true],
      ["old", false],
    ]);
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
