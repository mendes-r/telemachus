import { useEffect, useState } from "react";
import { errorMessage } from "./api.js";

/** Sent on the window when Telemachus writes a Benchmark's files, which nothing else announces. */
export const BENCHMARKS_CHANGED = "telemachus:benchmarks-changed";
export const benchmarksChanged = () => window.dispatchEvent(new Event(BENCHMARKS_CHANGED));

/**
 * What `load` answers, read again when `key` changes, when a Benchmark is written and when the window is focused: a
 * commit made meanwhile changes what is committed, and nothing announces it.
 */
export function useFetched<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; value?: T; error?: string }>({ key });
  useEffect(() => {
    let current = true;
    const read = () =>
      load()
        .then((value) => current && setState({ key, value }))
        .catch((e) => current && setState({ key, error: errorMessage(e) }));
    void read();
    const events = ["focus", BENCHMARKS_CHANGED];
    for (const event of events) window.addEventListener(event, read);
    return () => {
      current = false;
      for (const event of events) window.removeEventListener(event, read);
    };
    // `key` says what `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { key };
}
