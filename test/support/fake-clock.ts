import type { Clock } from "../../src/engine/index.js";

/** A clock the test moves by hand: a sleep ends once `advance` has passed its time, or when it is aborted. */
export function fakeClock(start = "2026-07-30T08:00:00.000Z") {
  let now = Date.parse(start);
  const sleepers = new Set<{ until: number; wake(): void }>();
  return {
    /** How many sleeps are waiting. */
    get sleeping() {
      return sleepers.size;
    },
    now: () => now,
    sleep: (ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        const wake = () => {
          sleepers.delete(sleeper);
          signal.removeEventListener("abort", wake);
          resolve();
        };
        const sleeper = { until: now + ms, wake };
        sleepers.add(sleeper);
        signal.addEventListener("abort", wake, { once: true });
      }),
    advance(ms: number) {
      now += ms;
      for (const s of [...sleepers]) if (s.until <= now) s.wake();
    },
  } satisfies Clock & Record<string, unknown>;
}
