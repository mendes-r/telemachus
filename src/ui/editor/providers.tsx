import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { ProviderInfo } from "../../engine/index.js";
import { api, errorMessage } from "../api.js";
import { reloadModelProfiles } from "../settings/reload.js";

type Providers = { list?: ProviderInfo[]; error?: string; refresh: () => void };

const ProvidersContext = createContext<Providers>({ refresh: () => {} });

/**
 * The one source of the Providers Telemachus supports and their state, for the whole app: loaded when the app opens
 * and when the window regains focus (so signing in or adding a key elsewhere shows up), and again on `refresh`, which
 * also skips the server's 30 second cache so the answer is never old. Everything that shows a Provider reads this, so a
 * refresh updates it all, whether each Model Profile can be used included. The list is undefined until the first
 * answer.
 */
export function ProvidersProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ list?: ProviderInfo[]; error?: string }>({});
  const [request, setRequest] = useState({ tick: 0, fresh: false });
  const refresh = () => setRequest((r) => ({ tick: r.tick + 1, fresh: true }));
  useEffect(() => {
    let stale = false;
    // The first Model Profiles are fetched by whoever shows them.
    if (request.tick > 0) reloadModelProfiles({ fresh: request.fresh });
    api.providers.list({ fresh: request.fresh }).then(
      (list) => void (stale || setState({ list })),
      (e) => void (stale || setState((s) => ({ ...s, error: errorMessage(e) }))),
    );
    return () => void (stale = true);
  }, [request]);
  useEffect(() => {
    const refocus = () => setRequest((r) => ({ tick: r.tick + 1, fresh: false }));
    window.addEventListener("focus", refocus);
    return () => window.removeEventListener("focus", refocus);
  }, []);
  return <ProvidersContext.Provider value={{ ...state, refresh }}>{children}</ProvidersContext.Provider>;
}

export const useProviders = () => useContext(ProvidersContext);
