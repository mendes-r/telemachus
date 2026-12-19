// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ModeToggle } from "../../src/ui/mode-toggle.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the mode switch", () => {
  it("lists Builder, Benchmark, then Run, with the thumb under the chosen one", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () =>
      createRoot(host).render(createElement(ModeToggle, { mode: "benchmark", onChange: () => {} })),
    );
    const group = host.querySelector('[role="group"]')!;
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Builder", "Benchmark", "Run"]);
    expect(group.getAttribute("data-mode")).toBe("benchmark");
    expect(group.querySelector('[aria-pressed="true"]')?.textContent).toBe("Benchmark");
  });
});
