// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { Problems } from "../../src/ui/run-figures.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function show(problems: Parameters<typeof Problems>[0]["problems"]) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () => createRoot(host).render(createElement(Problems, { problems })));
  return host;
}

describe("the Problems among a Run's figures", () => {
  it("are an error log that folds: open as a whole, each entry one line until it is opened", async () => {
    const host = await show([
      { step: "draft", title: "Tool refused", reason: "bash: not granted", fix: "Grant the Step that tool." },
      { title: "Run failed", reason: "timeout" },
    ]);
    const log = host.querySelector<HTMLDetailsElement>('section[aria-label="Problems"] > details')!;
    expect(log.open).toBe(true);
    expect(log.querySelector("summary")!.textContent).toBe("Problems (2)");
    const entries = [...log.querySelectorAll<HTMLDetailsElement>("li > details")];
    expect(entries.map((e) => e.open)).toEqual([false, false]);
    expect(entries.map((e) => e.querySelector("summary")!.textContent)).toEqual([
      "ERROR draft: Tool refused",
      "ERROR Run failed",
    ]);
    expect(entries[0]!.querySelector("pre")!.textContent).toBe("bash: not granted");
    expect(entries[0]!.textContent).toContain("Fix: Grant the Step that tool.");
  });

  it("are not shown when nothing went wrong", async () => {
    expect((await show([])).innerHTML).toBe("");
  });
});
