// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { useBandSize } from "../../src/ui/band-size.js";
import { Dock } from "../../src/ui/dock.js";
import { onFitGraph } from "../../src/ui/fit-graph.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness() {
  const [open, setOpen] = useState<string | null>("a");
  const size = useBandSize("builder", open);
  const bands = ["a", "b"].map((id) => ({ id, label: id.toUpperCase(), icon: null, panel: id }));
  return createElement(Dock, { bands, openId: open, onChange: setOpen, size });
}
async function show() {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  await act(async () => createRoot(host).render(createElement(Harness)));
  return host;
}
const edge = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="separator"]')!;
const press = (host: HTMLElement, key: string) =>
  act(async () => void edge(host).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const said = (host: HTMLElement) => edge(host).getAttribute("aria-valuetext");

beforeEach(() => localStorage.clear());

describe("A band's edge", () => {
  it("switches the full width with Enter, for the open band only", async () => {
    const host = await show();
    expect(said(host)).toBe("Usual width");
    await press(host, "Enter");
    expect(said(host)).toBe("Full width");
    await act(async () => host.querySelectorAll<HTMLElement>(".dock-band-button")[1]!.click());
    expect(edge(host).getAttribute("aria-label")).toBe("Width of B");
    expect(said(host)).toBe("Usual width");
  });

  it("moves with the arrow keys, down to a least width, fits the graph and is remembered", async () => {
    let fits = 0;
    const off = onFitGraph(() => fits++);
    const host = await show();
    await press(host, "Enter");
    expect(fits).toBe(0);
    await press(host, "ArrowLeft");
    expect(said(host)).toBe(`${window.innerWidth - 260} pixels`);
    expect(fits).toBe(1);
    off();
    expect(said(await show())).toBe(`${window.innerWidth - 260} pixels`);
  });

  it("ignores widths it can't read", async () => {
    localStorage.setItem("telemachus.bandWidths", "not JSON");
    expect(said(await show())).toBe("Usual width");
    localStorage.setItem("telemachus.bandWidths", '{"builder.a":"wide"}');
    expect(said(await show())).toBe("Usual width");
  });
});
