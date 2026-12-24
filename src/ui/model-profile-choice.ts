/** The Model Profile this browser picked, for the Guide and for Retrospectives, each apart. */

/** Where each is kept. */
export const GUIDE_CHOICE = "telemachus.guide.model";
export const RETROSPECTIVE_CHOICE = "telemachus.retrospective.model";

// Reaching for localStorage can itself throw, so it is only done inside the calls that catch.
export const browserStorage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

/** The name of the one picked; empty until someone picks. It is never written to a Workflow or the Workspace. */
export function readChoice(key: string, storage: Pick<Storage, "getItem"> = browserStorage): string {
  try {
    const held: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return typeof held === "string" ? held : "";
  } catch {
    return "";
  }
}

export function writeChoice(key: string, profile: string, storage: Pick<Storage, "setItem"> = browserStorage): void {
  try {
    storage.setItem(key, JSON.stringify(profile));
  } catch {
    // Storage is blocked or full: the choice lasts until the page is reloaded.
  }
}
