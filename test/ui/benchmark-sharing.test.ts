import { expect, it } from "vitest";
import { canShare, sharingLines } from "../../src/ui/benchmark-sharing-model.js";

const status = { branch: "telemachus/benchmarks", notShared: 2, fromTeammates: 1, conflicts: [] };

it("says where the Benchmarks are kept, how many Cases are not shared and how many came from teammates", () => {
  expect(sharingLines({ ...status, remote: "origin" })).toEqual([
    "Kept on the branch telemachus/benchmarks, shared with origin",
    "2 Benchmark Cases not shared",
    "1 Benchmark Case from teammates",
  ]);
  expect(sharingLines(status)[0]).toContain("this Workspace has no remote");
});

it("offers Share only with a remote, Cases to send and nothing left to pick", () => {
  expect(canShare({ ...status, remote: "origin" })).toBe(true);
  expect(canShare(status)).toBe(false);
  expect(canShare({ ...status, remote: "origin", notShared: 0 })).toBe(false);
  expect(canShare({ ...status, remote: "origin", conflicts: [{ key: "w/cases/a", workflow: "w", case: "a" }] })).toBe(
    false,
  );
});
