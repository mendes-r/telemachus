import { describe, expect, it } from "vitest";
import type { RunRetrospectives } from "../../src/engine/index.js";
import { followed, READY, viewOf, waitFor, type RetrospectiveView } from "../../src/ui/retrospective-view.js";

const at = (reports: string[], latest?: [string, "running" | "failed" | "cancelled"]) =>
  ({
    reports: reports.map((id) => ({ id })),
    ...(latest ? { latest: { id: latest[0], state: latest[1] } } : {}),
  }) as unknown as RunRetrospectives;
/** The view after the server has said each of these in turn. */
const after = (...said: RunRetrospectives[]) => said.reduce<RetrospectiveView | undefined>(followed, undefined)!;

describe("which report is open", () => {
  it("is the newest at first, and none while one is being made", () => {
    expect(viewOf(after(at(["b", "a"]))).open).toBe("b");
    expect(viewOf(after(at([]))).open).toBeNull();
    // Also after a reload.
    expect(viewOf(after(at(["a"], ["b", "running"]))).open).toBeNull();
  });

  it("is the new one for whoever waits for it", () => {
    const waiting = waitFor(after(at(["a"])), null);
    const made = [at(["a"], ["b", "running"]), at(["b", "a"])].reduce(followed, waiting);
    expect(viewOf(made)).toMatchObject({ open: "b", ready: null });
  });

  it("stays the one being read when another is made, which is offered", () => {
    const made = after(at(["a"]), at(["a"], ["b", "running"]), at(["b", "a"]));
    expect(viewOf(made)).toMatchObject({ open: "a", ready: "b", said: READY });
    expect(viewOf(waitFor(made, "b"))).toMatchObject({ open: "b", ready: null });
  });

  it("stays so too when its making was missed, as when the stream was cut", () => {
    expect(viewOf(after(at(["a"]), at(["b", "a"])))).toMatchObject({ open: "a", ready: "b" });
    expect(viewOf(after(at([], ["b", "running"]), at(["b"])))).toMatchObject({ open: "b", ready: null });
  });

  it("is the newest left when it is deleted", () => {
    expect(viewOf(after(at(["b", "a"]), at(["a"]))).open).toBe("a");
    expect(viewOf(after(at(["a"]), at([]))).open).toBeNull();
  });
});

describe("what is announced", () => {
  it("is nothing on arrival, then the start and the end, and no Turn", () => {
    expect(after(at(["a"])).said).toBe("");
    expect(after(at([], ["b", "running"])).said).toBe("");
    const started = after(at([]), at([], ["b", "running"]));
    expect(started.said).toContain("being made");
    const turned = followed(started, at([], ["b", "running"]));
    expect(turned.said).toBe(started.said);
    expect(followed(turned, at(["b"])).said).toBe(READY);
  });

  it("tells a cancelled one, and one that was lost with Telemachus", () => {
    const making = after(at([]), at([], ["b", "running"]));
    expect(followed(making, at([], ["b", "cancelled"])).said).toContain("cancelled");
    expect(followed(making, at([])).said).toContain("stopped before it was finished");
    // Its Notice announces a failure.
    expect(followed(making, at([], ["b", "failed"])).said).toBe("");
  });
});

it("a report that is there already is no longer being made", () => {
  expect(viewOf(after(at(["b"], ["b", "running"])))).toMatchObject({ open: "b", making: undefined });
});
