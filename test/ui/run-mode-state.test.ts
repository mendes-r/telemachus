import { describe, expect, it } from "vitest";
import { initialRunMode, runModeReducer, type RunModeAction } from "../../src/ui/run/run-mode-state.js";

const after = (...actions: RunModeAction[]) => actions.reduce(runModeReducer, initialRunMode);
const enter = (builderId: string | null): RunModeAction => ({ type: "enter", builderId });
const open: RunModeAction = { type: "open-run", runId: "r1", workflowId: "b" };

describe("runModeReducer", () => {
  it("enters Run mode on the Workflow open in Builder mode, with no Run", () => {
    expect(after(enter("a"))).toMatchObject({ workflowId: "a", runId: null, panelOpen: false });
    expect(after(enter("a"), enter(null))).toMatchObject({ workflowId: "a" });
  });

  it("keeps an open Run, and what is selected in it, across a mode switch", () => {
    const before = after(enter("a"), open, { type: "select", selection: { step: "s" } });
    expect(runModeReducer(before, enter("a"))).toEqual(before);
  });

  it("opens the panel on the Run itself when a Run is opened", () => {
    const state = after(enter("a"), { type: "select", selection: { step: "s" } }, open);
    expect(state).toMatchObject({ workflowId: "b", runId: "r1", selection: null, panelOpen: true });
  });

  it("opens a Run waiting for approval with the waiting Step selected", () => {
    const state = after({ type: "open-run", runId: "r1", workflowId: "b", waitingAt: "draft" });
    expect(state).toMatchObject({ runId: "r1", selection: { step: "draft" }, panelOpen: true });
  });

  it("opens the panel when a Step is selected, and leaves it as it is when the selection is cleared", () => {
    const selected = after({ type: "select", selection: { step: "s" } });
    expect(selected.panelOpen).toBe(true);
    expect(runModeReducer(selected, { type: "select", selection: null }).panelOpen).toBe(true);
    expect(after({ type: "select", selection: null }).panelOpen).toBe(false);
  });

  it("opens the panel on a selected Transition, and drops it with the Run", () => {
    const transition = { transition: { from: "a", to: "b" } };
    const selected = after(open, { type: "panel", open: false }, { type: "select", selection: transition });
    expect(selected).toMatchObject({ selection: transition, panelOpen: true });
    expect(runModeReducer(selected, { type: "choose", workflowId: "c" }).selection).toBeNull();
  });

  it("closes the Run when another Workflow is chosen", () => {
    expect(after(open, { type: "choose", workflowId: "c" })).toMatchObject({ workflowId: "c", runId: null });
  });

  it("returns to no Run with that Run's Inputs filled in", () => {
    const state = after(open, { type: "new-run", workflowId: "b", inputs: { topic: "x", count: 3, dry: false } });
    expect(state).toMatchObject({ workflowId: "b", runId: null, selection: null });
    expect(state.inputs.b).toEqual({ topic: "x", count: "3", dry: false });
  });
});
