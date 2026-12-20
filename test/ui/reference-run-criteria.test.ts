// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { RunRecord } from "../../src/engine/index.js";
import { GraderFieldset } from "../../src/ui/grader-fields.js";
import { graderForm } from "../../src/ui/grader-form.js";
import { ReferenceRunNote } from "../../src/ui/reference-run.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frozen = {
  id: "r1",
  workflowId: "answer",
  workflowName: "Answer",
  status: "succeeded",
  reference: {
    state: "frozen",
    caseId: "forty-two",
    grader: { type: "judge", rubric: "It is complete.", scale: "pass-fail" },
  },
} as unknown as RunRecord;
vi.mock("../../src/ui/use-live-data.js", () => ({ useRuns: () => [frozen] }));
vi.mock("../../src/ui/api.js", () => ({ api: {}, errorMessage: String }));

async function render(node: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () => createRoot(host).render(node));
  return host;
}

describe("a Case's criteria on screen", () => {
  it("shows a frozen Reference Run the criteria it was frozen with, and where they are changed", async () => {
    const host = await render(createElement(ReferenceRunNote, { run: frozen }));
    expect(host.textContent).toContain("Frozen as Benchmark Case forty-two of Answer.");
    expect(host.querySelector("pre")?.textContent).toBe("It is complete.");
    expect(host.textContent).toContain("changed in Benchmark mode");
    expect([...host.querySelectorAll("button")].map((b) => b.textContent)).toContain("Open it in Benchmark mode");
  });

  it("labels the judge's text What a good result is, with its hint", async () => {
    const form = { ...graderForm(), kind: "judge" as const };
    const host = await render(createElement(GraderFieldset, { form, onChange: () => {} }));
    const label = [...host.querySelectorAll("label")].find((l) => l.querySelector("textarea"))!;
    expect(label.textContent).toContain("What a good result is");
    expect(label.textContent).toContain("The judge grades against this");
    expect(host.textContent?.toLowerCase()).not.toContain("rubric");
  });
});
