// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { WorkflowsBand } from "../../src/ui/workflows-band.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entries = [
  { id: "a", valid: true, workflow: { name: "Alpha" } },
  { id: "b", valid: false, workflow: { name: "Beta" } },
] as never;

async function render(props: { dirty?: boolean; onOpen(id: string): void }) {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () =>
    createRoot(host).render(createElement(WorkflowsBand, { workflows: entries, loaded: true, openId: "a", ...props })),
  );
  const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name))!;
  return {
    host,
    button,
    click: (b: Element) => act(async () => b.dispatchEvent(new MouseEvent("click", { bubbles: true }))),
  };
}

describe("the shared Workflows band", () => {
  it("opens the Workflow clicked and marks the open one", async () => {
    const onOpen = vi.fn();
    const { button, click } = await render({ onOpen });
    expect(button("Alpha").getAttribute("aria-current")).toBe("true");
    await click(button("Beta"));
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("asks before another Workflow replaces unsaved edits", async () => {
    const onOpen = vi.fn();
    const { host, button, click } = await render({ onOpen, dirty: true });
    await click(button("Beta"));
    expect(onOpen).not.toHaveBeenCalled();
    expect(host.textContent).toContain("unsaved changes");
    await click(button("Discard"));
    expect(onOpen).toHaveBeenCalledWith("b");
  });
});
