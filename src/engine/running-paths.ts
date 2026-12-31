import { isGraphBubbleUp } from "@langchain/langgraph";

/**
 * The Parallel Paths of a Run that are under way. When one of them fails, the Run fails: the others are stopped at once,
 * and the failure is passed on only when all have settled, so that no Step says anything after the Run's end.
 */
export class RunningPaths {
  private readonly going = new Set<Promise<unknown>>();
  private readonly stopping = new AbortController();
  private failure?: { error: unknown };

  /** `onStop` closes what the Steps have open, just before they are stopped. */
  constructor(private readonly onStop: () => void) {}

  /** Aborted when a path has failed: the Steps of the others make no further model or tool calls. */
  get stopped(): AbortSignal {
    return this.stopping.signal;
  }

  /** Goes through one path. A path that pauses has settled: the others go on. */
  async run<T>(path: () => Promise<T>): Promise<T> {
    const going = path();
    this.going.add(going);
    try {
      return await going;
    } catch (error) {
      if (isGraphBubbleUp(error)) throw error;
      if (!this.failure) {
        this.failure = { error };
        this.onStop();
        this.stopping.abort(error);
      }
      await Promise.allSettled(this.going);
      // Every path throws the first failure, which is the Run's: what the others threw is only that they were stopped.
      throw this.failure.error;
    } finally {
      this.going.delete(going);
    }
  }
}

/** Settles as `work` does, or fails once `signal` is aborted, whether or not the work heeds it. */
export async function unlessAborted<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
  if (!signal) return work();
  signal.throwIfAborted();
  let stop!: () => void;
  const aborted = new Promise<never>((_, reject) => (stop = () => reject(signal.reason)));
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([work(), aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
