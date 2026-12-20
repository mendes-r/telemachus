// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onWorkflowChosen, openWorkflowSwitcher, WorkflowSwitcher } from "../../src/ui/workflow-switcher.js";

vi.mock("../../src/ui/use-live-data.js", () => ({
  useWorkflowTemplates: () => [
    {
      id: "review-loop",
      name: "Review loop",
      description: "Use when.",
      workflow: {
        name: "Review loop",
        inputs: [],
        steps: [{ id: "draft", instruction: "x", model: "" }],
        transitions: [],
      },
    },
  ],
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entries = [
  { id: "a", valid: true, workflow: { name: "Alpha" } },
  { id: "b", valid: false, workflow: { name: "Beta" } },
] as never;

type Props = Partial<Parameters<typeof WorkflowSwitcher>[0]>;

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

async function render(props: Props = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onOpen = vi.fn();
  const onCreate = vi.fn(async () => {});
  await act(async () =>
    root.render(
      createElement(WorkflowSwitcher, {
        workflows: entries,
        loaded: true,
        openId: "a",
        dirty: false,
        onOpen,
        onCreate,
        ...props,
      }),
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const find = (selector: string, text: string) =>
    [...host.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.includes(text));
  return {
    host,
    onOpen,
    onCreate,
    trigger: () => host.querySelector<HTMLButtonElement>("button.workflow-switcher")!,
    query: () => host.querySelector<HTMLInputElement>('[role="combobox"]'),
    option: (text: string) => find('[role="option"]', text),
    button: (text: string) => find("button", text),
    click: (el: Element | undefined) => act(async () => el!.dispatchEvent(new MouseEvent("click", { bubbles: true }))),
    key: (el: Element, key: string, init: KeyboardEventInit = {}) =>
      act(async () => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }))),
    type: (input: HTMLInputElement, value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }),
  };
}

describe("the Workflow switcher", () => {
  it("names the open Workflow, and says when it has problems", async () => {
    const { trigger } = await render({ openId: "b" });
    expect(trigger().textContent).toContain("Beta");
    expect(trigger().textContent).toContain("has problems");
  });

  it("opens the Workflow clicked in its palette", async () => {
    const { trigger, option, click, onOpen, host } = await render();
    await click(trigger());
    expect(option("Alpha")?.textContent).toContain("open");
    await click(option("Beta"));
    expect(onOpen).toHaveBeenCalledWith("b");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("tells the modes when a Workflow is chosen, the open one too, so Run mode can go back to it", async () => {
    const { trigger, option, click, onOpen } = await render();
    const heard = vi.fn();
    const stop = onWorkflowChosen(heard);
    await click(trigger());
    await click(option("Alpha"));
    expect(onOpen).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledWith("a");
    stop();
  });

  it("filters by name and opens the chosen one with Enter", async () => {
    const { trigger, query, type, key, click, onOpen, host } = await render();
    await click(trigger());
    await type(query()!, "bet");
    expect([...host.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual([
      "Betahas problems",
      "Create “bet”",
    ]);
    await key(query()!, "Enter");
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("asks before another Workflow replaces unsaved edits", async () => {
    const { trigger, option, button, click, onOpen, host } = await render({ dirty: true });
    await click(trigger());
    await click(option("Beta"));
    expect(onOpen).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Alpha has unsaved changes. Opening Beta discards them.");
    await click(button("Discard and open"));
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("creates a Workflow from what was typed, from the Workflow Template chosen", async () => {
    const { trigger, query, type, key, click, button, onCreate, host } = await render();
    await click(trigger());
    await type(query()!, "Release notes");
    await key(query()!, "ArrowUp");
    await key(query()!, "Enter");
    const name = [...host.querySelectorAll("label")].find((l) => l.textContent?.startsWith("New Workflow name"));
    expect(name?.querySelector("input")?.value).toBe("Release notes");
    await click([...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')][1]);
    await act(async () => button("Create")!.closest("form")!.requestSubmit());
    expect(onCreate).toHaveBeenCalledWith("Release notes", "review-loop");
  });

  it("opens with Ctrl+K and closes with Esc", async () => {
    const { host, key } = await render();
    await key(document.body, "k", { ctrlKey: true });
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    await key(dialog, "Escape");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("can be opened from elsewhere, such as the empty canvas, on its list or its form", async () => {
    const { host } = await render({ openId: null });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => openWorkflowSwitcher());
    expect(host.querySelector('[role="combobox"]')).not.toBeNull();
    await act(async () => openWorkflowSwitcher({ create: true }));
    expect(host.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("New Workflow");
  });
});
