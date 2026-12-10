import { useEffect, useState } from "react";
import type { RunEvent, RunRecord, RunWorkflow } from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { api } from "./api.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { followStream, reduceRun, type RunStream } from "./run-model.js";
import { useLoadedWorkflows } from "./use-live-data.js";

/** What the Operator can do to a Run. Each resolves true when it worked; on failure the reason is `actionError`. */
export interface RunActions {
  approve(): Promise<boolean>;
  reject(comment: string): Promise<boolean>;
  resume(): Promise<boolean>;
  /** Answers the Operator Question a Step is waiting on. */
  answer(text: string): Promise<boolean>;
  cancel(): Promise<boolean>;
}

const NO_EVENTS: RunEvent[] = [];

/** How to reopen the stream of everything following a Run: the Run view and the Performance band each have one. */
const followers = new Map<string, Set<() => void>>();

/**
 * Follows one Run: its events as a RunModel, its record for the header, the Workflow it came from, and the Operator's
 * actions. After an action every stream of the Run is reopened, because a Run's stream ends when it pauses or finishes
 * and the action is what sets it going again.
 */
export function useRun(runId: string) {
  const [generation, setGeneration] = useState(0);
  const streamKey = `${runId}:${generation}`;
  useEffect(() => {
    const reopen = () => setGeneration((n) => n + 1);
    const all = followers.get(runId) ?? new Set<() => void>();
    followers.set(runId, all.add(reopen));
    return () => {
      all.delete(reopen);
      if (all.size === 0) followers.delete(runId);
    };
  }, [runId]);

  // Events belong to the Run they were loaded for; another Run reads as empty until its replay arrives.
  const [stream, setStream] = useState<RunStream & { runId: string }>();
  useEffect(() => {
    const stop = api.runs.events(runId, (event) => {
      setStream((s) => ({ runId, ...followStream(s?.runId === runId ? s : undefined, streamKey, event) }));
      // Not on run-paused: a replayed pause may be followed by a decision. The server ends the stream itself.
      if (event.type === "run-finished") stop();
    });
    return stop;
  }, [runId, streamKey]);
  const events = stream?.runId === runId ? stream.events : NO_EVENTS;

  // The record is read again once the Run finishes, since its branch is made after the Run has started, and after the
  // Operator acts, since a resumed Run may have Steps that name another Model Profile.
  const done = events.some((e) => e.type === "run-finished");
  const [header, setHeader] = useState<{ runId: string; run: RunRecord }>();
  useEffect(() => {
    let current = true;
    api.runs
      .get(runId)
      .then((run) => current && setHeader({ runId, run }))
      // The header and graph are optional: the event stream still shows the Run.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [runId, done, generation]);
  const loaded = header?.runId === runId ? header : undefined;
  // The Workflow the Run used, read back by the engine. It is fetched again whenever the Workflow list changes, so an
  // edit to the file while the Run is open shows as a changed-since notice.
  const workflows = useLoadedWorkflows();
  const [drawn, setDrawn] = useState<{ runId: string; value: RunWorkflow }>();
  useEffect(() => {
    let current = true;
    api.runs
      .workflow(runId)
      .then((value) => current && setDrawn({ runId, value }))
      // The graph is optional: the event stream still shows the Run.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [runId, workflows]);
  const shown = drawn?.runId === runId ? drawn.value : undefined;
  // Undefined until the engine answers; null when the Workflow can't be read back.
  const workflow: Workflow | null | undefined = shown?.workflow;
  const changedSince = shown?.changedSince ?? false;

  const [failure, setFailure] = useState<(Failure & { runId: string }) | null>(null);
  async function act(action: () => Promise<unknown>) {
    try {
      await action();
      setFailure(null);
      followers.get(runId)?.forEach((reopen) => reopen());
      return true;
    } catch (e) {
      setFailure({ runId, ...failureOf(e) });
      return false;
    }
  }
  // Answering needs no new stream: the Run's own stream is still open and carries what follows.
  async function answer(text: string) {
    try {
      await api.runs.answer(runId, text);
      setFailure(null);
      return true;
    } catch (e) {
      setFailure({ runId, ...failureOf(e) });
      return false;
    }
  }
  const actions: RunActions = {
    answer,
    approve: () => act(() => api.runs.approve(runId)),
    reject: (comment) => act(() => api.runs.reject(runId, comment)),
    resume: () => act(() => api.runs.resume(runId)),
    cancel: () => act(() => api.runs.cancel(runId)),
  };

  return {
    model: reduceRun(events),
    run: loaded?.run,
    workflow,
    changedSince,
    actions,
    actionError: failure?.runId === runId ? failure : null,
  };
}
