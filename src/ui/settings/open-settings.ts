/**
 * Whether the settings view is open. Anything may open it, from either mode, with `openSettings()`; the app renders
 * the view once, over whatever is on screen.
 */
import { useSyncExternalStore } from "react";

export interface SettingsRequest {
  /** Open with the form for a new Model Profile ready to fill in. */
  newProfile: boolean;
}

let request: SettingsRequest | null = null;
const listeners = new Set<() => void>();

function set(next: SettingsRequest | null) {
  request = next;
  for (const listener of [...listeners]) listener();
}

export const openSettings = ({ newProfile = false }: Partial<SettingsRequest> = {}) => set({ newProfile });
export const closeSettings = () => set(null);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const get = () => request;

/** What the settings view was opened for, or null while it is closed. */
export const useSettingsRequest = () => useSyncExternalStore(subscribe, get, get);
