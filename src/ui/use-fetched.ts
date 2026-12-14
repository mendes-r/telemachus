import { useEffect, useState } from "react";
import { errorMessage } from "./api.js";

/**
 * What `load` answers, read again when `key` changes and when the window is focused: a commit made meanwhile changes
 * what is committed, and nothing announces it.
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
    window.addEventListener("focus", read);
    return () => {
      current = false;
      window.removeEventListener("focus", read);
    };
    // `key` says what `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { key };
}
