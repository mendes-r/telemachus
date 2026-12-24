import type { RunRetrospectives } from "../engine/index.js";
import type { Api } from "./api.js";

/**
 * Follows one Run's Retrospectives over the connection every list shares, which carries how far the one being made is
 * and otherwise only that something changed: the reports are fetched then, and each time the connection opens, as what
 * was said while it was cut is lost. Returns a stop function.
 */
export function followRetrospectives(
  api: Pick<Api["runs"]["retrospectives"], "list" | "subscribe">,
  runId: string,
  listener: (state: RunRetrospectives) => void,
): () => void {
  let known: RunRetrospectives | undefined;
  let loading = false;
  let stopped = false;
  /** Counts what was heard, so that a fetch it overtook is dropped and made again. */
  let heard = 0;

  const tell = (state: RunRetrospectives) => listener((known = state));
  async function load() {
    heard++;
    if (loading) return;
    loading = true;
    let at: number;
    do {
      at = heard;
      // A failed fetch keeps what is shown. The next change or connection tries again.
      const state = await api.list(runId).catch(() => undefined);
      if (stopped) return;
      if (state && at === heard) tell(state);
    } while (at !== heard);
    loading = false;
  }

  const stop = api.subscribe(
    (change) => {
      if (change.runId !== runId) return;
      if (change.making && known && !loading) tell({ ...known, latest: change.making });
      else void load();
    },
    () => void load(),
  );
  return () => {
    stopped = true;
    stop();
  };
}
