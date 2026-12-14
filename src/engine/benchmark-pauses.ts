/**
 * A Benchmark Run waiting out a subscription limit, by the time it is given: every Trial is held back until the reset
 * time, or for a while when the Provider gives none.
 */
import type { BenchmarkRunRecord } from "./benchmark-run-record.js";
import type { SubscriptionLimit } from "./host.js";

/** How long to wait at a limit with no reset time: twice as long each time nothing was graded in between. */
const FIRST_WAIT_MS = 15 * 60_000;
const LONGEST_WAIT_MS = 60 * 60_000;

/** The time a Benchmark Run waits by. */
export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Resolves once `ms` have passed, or as soon as `signal` is aborted. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/** The longest delay a timer takes; a longer sleep is slept in parts. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(ms, LONGEST_TIMER_MS));
      signal.addEventListener("abort", done, { once: true });
    }),
};

/** A Benchmark Run this process drives. */
export interface Going {
  record: BenchmarkRunRecord;
  done?: Promise<BenchmarkRunRecord>;
  /** Aborted when nothing is to be waited for any more: stopped, or the engine is closing. */
  halt: AbortController;
  /** The wait for the end of the pause, shared by everything held back by it. */
  waiting?: Promise<void>;
  /** The pauses with no reset time since a Trial was last graded. */
  guesses: number;
}

/** Holds every Trial back until a limit's reset time, or for a while when the Provider gives none. */
export function pause(going: Going, clock: Clock, { reason, resetsAt }: SubscriptionLimit): void {
  const now = clock.now();
  const reset = resetsAt ? Date.parse(resetsAt) : NaN;
  // A reset time that has passed says nothing: waiting for it would try again at once, over and over.
  const known = reset > now;
  const current = going.record.pause;
  if (current && !known) return;
  const resumes = known ? reset : now + Math.min(FIRST_WAIT_MS * 2 ** going.guesses++, LONGEST_WAIT_MS);
  if (current && resumes <= Date.parse(current.resumesAt)) return;
  going.record.pause = { reason, ...(known ? { resetsAt } : {}), resumesAt: new Date(resumes).toISOString() };
}

/** Waits for the end of the pause, or until nothing is to be waited for, and saves that it is over. */
async function waitOut({ record, halt }: Going, clock: Clock, save: () => Promise<void>): Promise<void> {
  const left = () => Date.parse(record.pause!.resumesAt) - clock.now();
  while (!halt.signal.aborted && left() > 0) await clock.sleep(left(), halt.signal);
  if (halt.signal.aborted) return;
  delete record.pause;
  await save();
}

/** Resolves once nothing holds the Benchmark Run back: at once when it is not paused. */
export async function resumed(going: Going, clock: Clock, save: () => Promise<void>): Promise<void> {
  // Asked again after each wait: a new pause may have begun while the end of the last one was being saved.
  while (going.record.pause && !going.halt.signal.aborted)
    // Cleared only once it has settled, which is after it is assigned: a wait that is over at once would otherwise
    // be kept for good, and no later pause would be waited for.
    await (going.waiting ??= waitOut(going, clock, save).finally(() => (going.waiting = undefined)));
}

/** Starts no more Trials, and waits for no limit. */
export function halt(going: Going, why: "budget" | "operator"): void {
  going.record.stopped ??= why;
  delete going.record.pause;
  going.halt.abort();
}
