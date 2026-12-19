import { expect, it } from "vitest";
import { caseRunRows } from "../../src/ui/benchmark-case-model.js";
import type { CaseRun } from "../../src/engine/index.js";

const run = (over: Partial<CaseRun>): CaseRun => ({
  id: "r1",
  startedAt: "2026-01-02T10:00:00Z",
  status: "finished",
  measured: {},
  trials: [],
  ...over,
});
const trial = (number: number, grade?: number) => ({
  number,
  status: grade === undefined ? ("ungraded" as const) : ("graded" as const),
  ...(grade === undefined ? {} : { grade }),
});

it("names the version each Benchmark Run measured, and what its Trials did on the Case", () => {
  const rows = caseRunRows([
    run({ id: "a", measured: { version: "abcdef1234" }, trials: [trial(1, 1), trial(2, 0), trial(3)] }),
    run({ id: "b", trials: [trial(1, 1)] }),
  ]);

  expect(rows[0]).toMatchObject({
    id: "a",
    measured: "Version abcdef1",
    summary: "1 of 2 graded Trials passed; 1 not graded",
    note: undefined,
  });
  expect(rows[1]).toMatchObject({ measured: "Working copy, not committed", summary: "1 of 1 graded Trial passed" });
});

it("says why a Benchmark Run's Trials are left out of Comparisons on the Case, or why it has none", () => {
  const rows = caseRunRows([
    run({ id: "a", trials: [trial(1, 1)], changed: "grader" }),
    run({ id: "b", trials: [trial(1, 1)], changed: "case" }),
    run({ id: "c", excluded: ['Input "x" is not declared by the Workflow'] }),
    run({ id: "d", status: "running", trials: [{ number: 1, status: "waiting" }] }),
  ]);

  expect(rows.map((r) => [r.id, r.note, r.summary])).toEqual([
    ["a", "Left out of Comparisons on this Case: its criteria changed since", "1 of 1 graded Trial passed"],
    [
      "b",
      "Left out of Comparisons on this Case: what it starts from or is given changed since",
      "1 of 1 graded Trial passed",
    ],
    ["c", 'Excluded from this Benchmark Run: Input "x" is not declared by the Workflow', "No Trials"],
    ["d", undefined, "No Trial graded yet"],
  ]);
});
