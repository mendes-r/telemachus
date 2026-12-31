import { useEffect, useMemo, useReducer, useState } from "react";
import { api, ApiError } from "./api.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { createRunFollowers } from "./run-follower.js";
import { live } from "./use-live-data.js";

/** What the Operator can do to a Run. Each resolves true when it worked; on failure the reason is `actionError`. */
export interface RunActions {
  approve(step: string): Promise<boolean>;
  reject(step: string, comment: string): Promise<boolean>;
  resume(step: string): Promise<boolean>;
  /**
   * Answers an Operator Question, by its id, with text, images (as base64) or both. `refused` is why its images were, which is shown beside them and not as `actionError`.
   */
  answer(text: string, images: string[], questionId?: string): Promise<{ sent: boolean; refused?: string }>;
  cancel(): Promise<boolean>;
}

/** The browser's: the Run view and the Run details band share the stream of the Run they both show. */
const followers = createRunFollowers(api, live.workflows);

/**
 * Follows one Run: its events as a RunModel, its record for the header, the Workflow it came from, what is left of its
 * branch, and the Operator's actions.
 */
export function useRun(runId: string) {
  const follower = useMemo(() => followers.of(runId), [runId]);
  // Not useSyncExternalStore: it renders for every event, and a long Run replays thousands at once.
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = follower.subscribe(changed);
    // What another view of the Run had already learnt.
    changed();
    return stop;
  }, [follower]);
  const { model, run, drawn, branch } = follower.get();

  const [failure, setFailure] = useState<(Failure & { runId: string }) | null>(null);
  async function act(action: Promise<void>) {
    try {
      await action;
      setFailure(null);
      return true;
    } catch (e) {
      setFailure({ runId, ...failureOf(e) });
      return false;
    }
  }
  const actions: RunActions = {
    async answer(text, images, questionId) {
      let refused: string | undefined;
      const sent = await act(
        follower.answer(text, images, questionId).catch((e: unknown) => {
          if (!(e instanceof ApiError) || e.code !== "invalid-image") throw e;
          refused = e.message;
        }),
      );
      return refused === undefined ? { sent } : { sent: false, refused };
    },
    approve: (step) => act(follower.approve(step)),
    reject: (step, comment) => act(follower.reject(step, comment)),
    resume: (step) => act(follower.resume(step)),
    cancel: () => act(follower.cancel()),
  };

  return {
    model,
    run,
    // Undefined until the engine answers; null when the Workflow can't be read back.
    workflow: drawn?.workflow,
    changedSince: drawn?.changedSince ?? false,
    branch,
    discardBranch: () => follower.discardBranch(),
    actions,
    actionError: failure?.runId === runId ? failure : null,
  };
}
