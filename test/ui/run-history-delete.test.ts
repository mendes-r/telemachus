// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { RunRecord } from "../../src/engine/index.js";
import { History } from "../../src/ui/run-mode.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../src/ui/use-live-data.js", () => ({
  live: { workflows: { subscribe: () => () => {} } },
  useRuns: () => [],
  useLoadedRuns: () => [],
  useWorkflows: () => [],
  useLoadedWorkflows: () => [],
  useModelProfiles: () => [],
  useLoadedModelProfiles: () => ({ profiles: [] }),
}));
vi.mock("../../src/ui/api.js", () => ({ api: { runs: { remove: () => Promise.resolve() } }, errorMessage: String }));

const run = (reference?: { state: string }): RunRecord =>
  ({
    id: "r1",
    workflowName: "Answer",
    startedAt: "2026-01-01T00:00:00Z",
    status: "succeeded",
    reference,
  }) as unknown as RunRecord;

async function confirmation(r: RunRecord) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () =>
    createRoot(host).render(createElement(History, { runs: [r], openId: null, onOpen: () => {}, onDeleted: () => {} })),
  );
  await act(async () => host.querySelector<HTMLElement>(".run-history-delete")!.click());
  return host.querySelector(".run-history-confirm")!.textContent!;
}

describe("deleting from the Run history", () => {
  it("warns that a waiting Reference Run will be lost as a Benchmark Case", async () => {
    expect(await confirmation(run({ state: "waiting" }))).toContain("can't become a Benchmark Case");
  });

  it.each([[{ state: "frozen" }], [{ state: "discarded" }], [undefined]])(
    "asks the ordinary question for %j",
    async (reference) => {
      const text = await confirmation(run(reference));
      expect(text).toContain("Delete this Run from history?");
      expect(text).not.toContain("Benchmark Case");
    },
  );
});
