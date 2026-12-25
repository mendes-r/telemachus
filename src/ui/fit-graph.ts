/** Asks the graph beside the Dock to fit itself again, after its room was changed by hand. */
const listeners = new Set<() => void>();

export const fitGraph = () => {
  for (const listener of [...listeners]) listener();
};

/** Calls `listener` whenever the graph's room changed. Returns an unsubscribe function. */
export function onFitGraph(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
