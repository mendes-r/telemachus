// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { keepDroppedFilesOut } from "../../src/ui/dropped-files.js";
import { reduceRun } from "../../src/ui/run-model.js";
import { RunPanel } from "../../src/ui/run-panel.js";
import type { RunActions } from "../../src/ui/use-run.js";
import { JPEG, PNG } from "../support/images.js";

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
});

const askedAt = "2026-01-01T00:00:00.000Z";
const started: RunEvent[] = [{ type: "run-started" }, { type: "step-started", step: "a" }];
const asked = (more: object = {}): RunEvent => ({
  type: "question-asked",
  step: "a",
  attempt: 1,
  question: "Which?",
  askedAt,
  questionId: "q",
  ...more,
});
const answered: RunEvent = {
  type: "question-answered",
  step: "a",
  attempt: 1,
  question: "Which?",
  answer: "These",
  images: [
    { id: "i1", type: "image/png", size: 3 },
    { id: "i2", type: "image/png", size: 3 },
  ],
  outcome: "answered",
  askedAt,
  waitedMs: 5,
  questionId: "q",
};

const answer = vi.fn<RunActions["answer"]>();
beforeEach(() => void answer.mockReset().mockResolvedValue({ sent: true }));
const show = (events: RunEvent[]) =>
  act(() =>
    root.render(
      createElement(RunPanel, {
        model: reduceRun(events),
        picked: null,
        actions: { answer } as unknown as RunActions,
        imageUrl: (image: string) => `/images/${image}`,
      }),
    ),
  );

const named = <T extends HTMLElement>(role: string, name: string) =>
  [...host.querySelectorAll<T>(role)].find((e) => (e.getAttribute("aria-label") ?? e.textContent) === name)!;
const box = () => named<HTMLTextAreaElement>("textarea", "Answer");
const send = () => named<HTMLButtonElement>("button", "Send answer");
const attached = () =>
  [...host.querySelectorAll('[aria-label="Attached images"] img')].map((i) => i.getAttribute("alt"));
const alert = () => host.querySelector('[role="alert"]')?.textContent;
const file = (bytes: Buffer, name: string) => new File([new Uint8Array(bytes)], name);

/** Gives the box files, by dropping or pasting them, and waits until they have been read. */
async function give(how: "drop" | "paste", files: File[], text = "") {
  const event = new Event(how, { bubbles: true, cancelable: true });
  const transfer = { files, types: ["Files"], getData: () => text };
  Object.assign(event, { dataTransfer: transfer, clipboardData: transfer });
  await act(async () => {
    box().dispatchEvent(event);
    await new Promise((r) => setTimeout(r, 50));
  });
  return event;
}
const click = (button: HTMLElement) =>
  act(async () => {
    button.click();
    await new Promise((r) => setTimeout(r, 0));
  });

describe("the answer box", () => {
  it("sends images alone, dropped and pasted, without the one that was removed", async () => {
    show([...started, asked()]);
    expect(send().disabled).toBe(true);
    await give("drop", [file(PNG, "one.png"), file(PNG, "two.png")]);
    await give("paste", [file(JPEG, "three.jpg")]);
    expect(attached()).toEqual(["one.png", "two.png", "three.jpg"]);
    await click(named("button", "Remove two.png"));
    expect(attached()).toEqual(["one.png", "three.jpg"]);
    // The keyboard is not left nowhere.
    expect(document.activeElement).toBe(box());
    await click(send());
    expect(answer).toHaveBeenCalledWith("", [PNG.toString("base64"), JPEG.toString("base64")], "q");
  });

  it("says why a file is refused, by its content, and keeps the others", async () => {
    show([...started, asked()]);
    await give("drop", [
      file(Buffer.from("<svg/>"), "drawing.png"),
      file(Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), "big.png"),
      file(PNG, "fine.png"),
    ]);
    expect(attached()).toEqual(["fine.png"]);
    expect(alert()).toContain("drawing.png is not a PNG, JPEG, GIF or WebP image.");
    expect(alert()).toContain("big.png is larger than 5 MB.");
    await give(
      "drop",
      Array.from({ length: 5 }, (_, i) => file(PNG, `${i}.png`)),
    );
    expect(attached()).toHaveLength(5);
    expect(alert()).toBe("An answer can hold at most 5 images.");
  });

  it("keeps the images and says why when the engine refuses them", async () => {
    answer.mockResolvedValue({ sent: false, refused: "These images are too large to send." });
    show([...started, asked()]);
    await give("drop", [file(PNG, "one.png")]);
    await click(send());
    expect(alert()).toBe("These images are too large to send.");
    expect(attached()).toEqual(["one.png"]);
  });

  it("lets text that was copied with a picture of itself paste as text", async () => {
    show([...started, asked()]);
    const event = await give("paste", [file(PNG, "cells.png")], "A1\tB1");
    expect(event.defaultPrevented).toBe(false);
    expect(attached()).toEqual([]);
  });

  it("can't be given images where the Provider takes none, and says so", async () => {
    show([...started, asked({ noImages: "not available on this Provider yet" })]);
    const attach = named<HTMLButtonElement>("button", "Attach images");
    expect(attach.getAttribute("aria-disabled")).toBe("true");
    const why = document.getElementById(attach.getAttribute("aria-describedby")!)!;
    expect(why.textContent).toBe("Images can't be attached: not available on this Provider yet.");
    await give("drop", [file(PNG, "one.png")]);
    expect(attached()).toEqual([]);
  });
});

describe("an Answer's images in the feed", () => {
  const images = () => [...host.querySelectorAll<HTMLImageElement>(".feed-answer img")];

  it("are shown while the Run is unfinished, and open larger", async () => {
    show([...started, asked(), answered]);
    expect(images().map((i) => [i.getAttribute("src"), i.alt])).toEqual([
      ["/images/i1", "Image 1 of 2 in the answer"],
      ["/images/i2", "Image 2 of 2 in the answer"],
    ]);
    await click(images()[1]!.closest("button")!);
    expect(host.querySelector("dialog img")!.getAttribute("src")).toBe("/images/i2");
  });

  it("are counted once the Run has finished", () => {
    show([...started, asked(), answered, { type: "run-finished", status: "succeeded" }]);
    expect(images()).toEqual([]);
    expect(host.querySelector(".feed-answer")!.textContent).toBe("These2 images, no longer kept");
  });

  it("are counted when Telemachus no longer has them", () => {
    show([...started, asked(), answered]);
    act(() => void images()[0]!.dispatchEvent(new Event("error")));
    expect(host.querySelector(".feed-answer")!.textContent).toContain("2 images, no longer kept");
  });
});

it("a file dropped where nothing takes it does not replace the page, and the page's own dragging is left alone", () => {
  const page = new EventTarget();
  keepDroppedFilesOut(page as unknown as Window);
  const drop = (types: string[]) => {
    const event = Object.assign(new Event("drop", { cancelable: true }), { dataTransfer: { types } });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(drop(["Files"])).toBe(true);
  expect(drop(["application/x-skill"])).toBe(false);
});
