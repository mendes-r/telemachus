// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Notice, type NoticeLevel, type NoticeProps } from "../../src/ui/notice.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const scrollIntoView = vi.fn();

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** A Notice with its text as its child, as the component is used. */
const make = (props: Omit<NoticeProps, "children">, text = "Failed") =>
  createElement(Notice, props as NoticeProps, text);

const render = (element: React.ReactElement) => act(() => root.render(element));
const notice = () => host.querySelector<HTMLElement>(".notice");
const dismiss = () => host.querySelector<HTMLButtonElement>(".notice-dismiss");

describe("Notice", () => {
  it.each<[NoticeLevel, string]>([
    ["error", "alert"],
    ["warning", "alert"],
    ["info", "status"],
  ])("a %s is announced as %s and says its level", (level, role) => {
    render(make({ level }, "Something to know"));
    expect(notice()!.getAttribute("role")).toBe(role);
    expect(notice()!.dataset.level).toBe(level);
    expect(notice()!.classList.contains(`notice-${level}`)).toBe(true);
    expect(notice()!.textContent).toContain("Something to know");
  });

  it("is scrolled into view when it appears", () => {
    render(make({ level: "error" }));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("has no dismiss button unless it is given a dismiss handler", () => {
    render(make({ level: "error" }));
    expect(dismiss()).toBeNull();
  });

  it("is dismissed by its button, which is a keyboard control with a name", () => {
    const onDismiss = vi.fn();
    render(make({ level: "error", onDismiss }));
    const button = dismiss()!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe("Dismiss");
    act(() => button.click());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("stays as long as its owner renders it, however often the page re-renders", () => {
    const element = make({ level: "error" });
    render(element);
    render(element);
    expect(notice()!.textContent).toContain("Failed");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("shows its action beside its message", () => {
    render(make({ level: "warning", action: createElement("button", null, "Open settings") }, "Named"));
    const buttons = [...notice()!.querySelectorAll("button")].map((b) => b.textContent);
    expect(buttons).toEqual(["Open settings"]);
  });
});
