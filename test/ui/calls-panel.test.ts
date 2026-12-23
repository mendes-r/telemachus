// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunPanel } from "../../src/ui/run-panel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const call = (tool: string, failed = false): RunEvent => ({
  type: "tool-call",
  step: "a",
  tool,
  args: {},
  result: "r",
  ...(failed ? { failed } : {}),
});
const calls = (...tools: string[]) => tools.map((tool) => call(tool));
const JSON_REPLY = '{"plan":"P"}';
const says = (text: string): RunEvent => ({ type: "activity", step: "a", text });
const turn: RunEvent = { type: "turn", step: "a", turn: 2 };
const output: RunEvent = { type: "step-output", step: "a", output: JSON_REPLY };

const show = (...events: RunEvent[]) =>
  act(() =>
    root.render(
      createElement(RunPanel, {
        model: reduceRun([{ type: "step-started", step: "a" }, ...events]),
        picked: null,
        actions: {} as never,
      }),
    ),
  );
type Line = string | Line[];
/** The calls as they are laid out: a fold is a list that starts with its own line, and `+` marks what is open. */
const lines = (within: Element = host.querySelector(".feed-body")!): Line[] =>
  [...within.children].flatMap((el): Line[] => {
    if (!(el instanceof HTMLDetailsElement) || el.className !== "feed-fold") return [];
    const name = `${el.querySelector("summary")!.textContent}${el.open ? "+" : ""}`;
    const inside = el.querySelector(".feed-calls");
    return [inside ? [name, ...lines(inside)] : name];
  });
const press = (name: string) =>
  act(() => [...host.querySelectorAll("summary")].find((s) => s.textContent === name)!.click());
/** Scrolls the feed to `top` of a thousand pixels, of which a hundred show. */
const scrollTo = (top: number) => {
  const feed = host.querySelector<HTMLElement>(".feed-panel-feed")!;
  Object.defineProperties(feed, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 100, configurable: true },
  });
  act(() => {
    feed.scrollTop = top;
    feed.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
};
const readBack = () => scrollTo(300);
const readNewest = () => scrollTo(900);

describe("tool calls in the Run panel", () => {
  it("are folded once three in a row have worked", () => {
    show(...calls("x", "y"));
    expect(lines()).toEqual(["x", "y"]);
    show(...calls("x", "y", "z"));
    expect(lines()).toEqual([["Used 3 tools", "x", "y", "z"]]);
  });

  it("leave one the Operator opened open and in its place, with the others folded around it", () => {
    show(...calls("x", "y"));
    press("y");
    show(...calls("x", "y", "z"));
    readNewest();
    expect(lines()).toEqual(["x", "y+", "z"]);
    show(...calls("x", "y", "z", "v", "w"));
    expect(lines()).toEqual(["x", "y+", ["Used 3 tools", "z", "v", "w"]]);
    // Closed again, it doesn't vanish from under the pointer.
    press("y");
    readNewest();
    expect(lines()).toEqual(["x", "y", ["Used 3 tools", "z", "v", "w"]]);
  });

  it("stay as they were when a reply is shown as the Output instead", () => {
    const events = [call("x"), says(JSON_REPLY), turn, call("y"), call("z")];
    show(...events);
    press("y");
    show(...events, output);
    readNewest();
    expect(lines()).toEqual(["x", "y+", "z"]);
  });

  it("keep two folds apart when the reply between them is shown as the Output instead", () => {
    const events = [...calls("a", "b", "c"), says(JSON_REPLY), turn, ...calls("x", "y", "z"), call("w")];
    show(...events);
    press("Used 4 tools");
    show(...events, output);
    readNewest();
    expect(lines()).toEqual([
      ["Used 3 tools", "a", "b", "c"],
      ["Used 4 tools+", "x", "y", "z", "w"],
    ]);
  });

  it("are not folded while the Operator reads back, and are on return to the newest text", () => {
    show(...calls("x", "y"));
    readBack();
    show(...calls("x", "y", "z"));
    expect(lines()).toEqual(["x", "y", "z"]);
    show(...calls("x", "y", "z", "w"));
    expect(lines()).toEqual(["x", "y", "z", "w"]);
    readNewest();
    expect(lines()).toEqual([["Used 4 tools", "x", "y", "z", "w"]]);
  });

  it("stay in the fold they were in while the Operator reads back, with what was opened in it open", () => {
    show(...calls("x", "y", "z"));
    readBack();
    press("Used 3 tools");
    press("y");
    readBack();
    show(...calls("x", "y", "z", "w"));
    expect(lines()).toEqual([["Used 4 tools+", "x", "y+", "z", "w"]]);
    readNewest();
    expect(lines()).toEqual([["Used 4 tools+", "x", "y+", "z", "w"]]);
  });

  it("leave a failed one in view between folds", () => {
    show(...calls("x", "y", "z"), call("bad", true), ...calls("v"));
    expect(lines()).toEqual([["Used 3 tools", "x", "y", "z"], "bad", "v"]);
  });
});
