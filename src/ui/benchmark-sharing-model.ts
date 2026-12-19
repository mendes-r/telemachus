import type { SharingStatus } from "../engine/index.js";

/** Where the docs page on sharing the branch lies. */
export const SHARING_DOCS = "https://github.com/mendes-r/telemachus/blob/main/docs/sharing-benchmarks.md";

const cases = (n: number) => `${n} ${n === 1 ? "Benchmark Case" : "Benchmark Cases"}`;

/** What the status line says: where the Benchmarks are kept, and what is and is not shared. */
export function sharingLines(status: SharingStatus): string[] {
  return [
    status.remote
      ? `Kept on the branch ${status.branch}, shared with ${status.remote}`
      : `Kept on the branch ${status.branch}, on this machine only: this Workspace has no remote`,
    `${cases(status.notShared)} not shared`,
    `${cases(status.fromTeammates)} from teammates`,
  ];
}

/** Whether Share has something to do: there is a remote, and Cases that are not on it. */
export const canShare = (status: SharingStatus) =>
  !!status.remote && status.notShared > 0 && status.conflicts.length === 0;
