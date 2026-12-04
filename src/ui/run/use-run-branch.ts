import { useEffect, useState } from "react";
import { api, ApiError, errorMessage } from "../api.js";

export interface RunBranch {
  diff: string | null;
  discarded: boolean;
  error: string | null;
  discard(): Promise<void>;
}

type Loaded = { runId: string | null; diff: string | null; discarded: boolean; error: string | null };

const nothing = (runId: string | null): Loaded => ({ runId, diff: null, discarded: false, error: null });

const failure = (e: unknown) =>
  e instanceof ApiError && e.code === "run-discarded" ? { discarded: true } : { error: errorMessage(e) };

/** The diff of a finished Run's branch and the action to discard the branch and worktree. Telemachus never merges. */
export function useRunBranch(runId: string | null, finished: boolean): RunBranch {
  const [state, setState] = useState(() => nothing(runId));
  // What was loaded for another Run reads as nothing.
  const { diff, discarded, error } = state.runId === runId ? state : nothing(runId);
  const set = (of: string, change: Partial<Loaded>) =>
    setState((s) => ({ ...(s.runId === of ? s : nothing(of)), ...change }));
  useEffect(() => {
    if (!runId || !finished) return;
    api.runs
      .diff(runId)
      .then((diff) => set(runId, { diff }))
      .catch((e) => set(runId, failure(e)));
  }, [runId, finished]);
  async function discard() {
    if (!runId) return;
    try {
      await api.runs.discard(runId);
      set(runId, { discarded: true });
    } catch (e) {
      set(runId, failure(e));
    }
  }
  return { diff, discarded, error, discard };
}
