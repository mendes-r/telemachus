// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Notice, type NoticeLevel, type NoticeProps } from "../../src/ui/notice.js";
import { INFO_FRESH_MS, NoticeSign } from "../../src/ui/notice-sign.js";
import { WorkflowProblems } from "../../src/ui/workflow-problems.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const note = (props: Omit<NoticeProps, "children">, text = "Failed") =>
  createElement(Notice, props as NoticeProps, text);
/** The page: what it renders, with the one sign beside it, as main.tsx has it. */
const render = (...children: ReactElement[]) =>
  act(() => root.render(createElement(Fragment, null, ...children, createElement(NoticeSign))));

const sign = () => document.querySelector<HTMLElement>(".notice-sign")!;
const toggle = () => sign().querySelector<HTMLButtonElement>(".notice-sign-toggle");
const expanded = () => toggle()!.getAttribute("aria-expanded") === "true";
/** Opens the list, if a message has not opened it already. */
const open = () => {
  if (!expanded()) act(() => toggle()!.click());
};
const rows = () => [...sign().querySelectorAll<HTMLElement>(".notice-sign-list > .notice")];
const region = (role: string) => sign().querySelector<HTMLElement>(`[role="${role}"]`)!;

describe("Notice", () => {
  it("is not shown where it is rendered, but in the sign", () => {
    render(createElement("section", { id: "panel" }, note({ level: "error" })));
    expect(document.getElementById("panel")!.textContent).toBe("");
    open();
    expect(rows().map((r) => r.textContent)).toEqual(["Failed×"]);
  });

  it.each<[NoticeLevel, string]>([
    ["error", "alert"],
    ["warning", "alert"],
    ["info", "status"],
  ])("a %s is announced as %s while the sign is closed, and its row says its level", (level, role) => {
    render(note({ level }, "Something to know"));
    expect(region(role).textContent).toContain("Something to know");
    open();
    expect(rows()[0]!.dataset.level).toBe(level);
  });

  it("takes no room until there is something to say", () => {
    render();
    expect(toggle()).toBeNull();
  });

  it("takes its colour and count from what is new, the worst first", () => {
    render(note({ level: "info", id: "a" }, "Saved."), note({ level: "error", id: "b" }, "Broke."));
    expect(sign().dataset.worst).toBe("error");
    expect(toggle()!.title).toBe("Messages: 2 new messages");
    open();
    expect(rows().map((r) => r.dataset.level)).toEqual(["error", "info"]);
  });

  it("stops counting an info as new after a few seconds, and keeps it in the list", () => {
    vi.useFakeTimers();
    render(note({ level: "info" }, "Saved."));
    act(() => vi.advanceTimersByTime(INFO_FRESH_MS + 10));
    expect(toggle()!.title).toBe("Messages");
    open();
    expect(rows()).toHaveLength(1);
  });

  it.each<NoticeLevel>(["error", "warning", "info"])(
    "opens by itself when a new %s arrives, leaving focus be",
    (level) => {
      const field = document.body.appendChild(document.createElement("input"));
      field.focus();
      render(note({ level }));
      expect(expanded()).toBe(true);
      expect(document.activeElement).toBe(field);
      field.remove();
    },
  );

  it("once closed, stays closed until something new arrives", () => {
    render(note({ level: "error" }, "Once"));
    act(() => toggle()!.click());
    render(note({ level: "error" }, "Once"));
    expect(expanded()).toBe(false);
    render(note({ level: "error" }, "Twice"));
    expect(expanded()).toBe(true);
  });

  it("closes on a click anywhere else", () => {
    render(note({ level: "error" }));
    act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(expanded()).toBe(false);
  });

  it("does not open for the Workflow's problems, which change as the Designer edits", () => {
    render(createElement(WorkflowProblems, { problems: [{ message: "has no instruction" }], heading: "can't run" }));
    expect(expanded()).toBe(false);
  });

  it("shows the same message from two owners once", () => {
    render(note({ level: "error", id: "a" }, "Same"), note({ level: "error", id: "b" }, "Same"));
    open();
    expect(rows()).toHaveLength(1);
  });

  it("is dismissed by its owner's handler, from a keyboard control with a name", () => {
    const onDismiss = vi.fn();
    render(note({ level: "error", onDismiss }));
    open();
    const button = rows()[0]!.querySelector<HTMLButtonElement>(".notice-dismiss")!;
    expect(button.getAttribute("aria-label")).toBe("Dismiss");
    act(() => button.click());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("without a handler, is put away until its owner says something new", () => {
    render(note({ level: "error" }, "Once"));
    open();
    act(() => rows()[0]!.querySelector<HTMLButtonElement>(".notice-dismiss")!.click());
    expect(toggle()).toBeNull();
    render(note({ level: "error" }, "Twice"));
    open();
    expect(rows().map((r) => r.textContent)).toEqual(["Twice×"]);
  });

  it("leaves when its owner stops rendering it", () => {
    render(note({ level: "error" }));
    render();
    expect(toggle()).toBeNull();
  });

  it("shows its action beside its message", () => {
    render(note({ level: "warning", action: createElement("button", null, "Open settings") }, "Named"));
    open();
    const buttons = [...rows()[0]!.querySelectorAll("button")].map((b) => b.textContent);
    expect(buttons).toEqual(["Open settings", "×"]);
  });

  it("puts the Workflow's problems first, with no dismiss, and opens for them when asked", () => {
    render(
      note({ level: "error" }),
      createElement(WorkflowProblems, {
        problems: [{ message: "has no instruction", step: "draft" }],
        heading: "this Workflow can't run",
        defaultOpen: true,
      }),
    );
    expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(rows()[0]!.dataset.level).toBe("problems");
    expect(rows()[0]!.textContent).toContain("1 problem: this Workflow can't run");
    expect(rows()[0]!.querySelector(".notice-dismiss")).toBeNull();
  });

  it("goes inside an open modal dialog, which puts everything else out of reach", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    render(note({ level: "error" }));
    await act(async () => {});
    expect(dialog.querySelector(".notice-sign")).not.toBeNull();
    dialog.remove();
    await act(async () => {});
    expect(host.querySelector(".notice-sign")).not.toBeNull();
  });
});
