/** What the Retrospective tab shows as the server tells how a Run's Retrospectives stand. Pure. */
import type { RetrospectiveProgress, RunRetrospectives } from "../engine/index.js";

export interface RetrospectiveView {
  known: RunRetrospectives;
  /** The report that is open. Null when there is none, or when the one being made is waited for. */
  open: string | null;
  /** A report made while another was being read. */
  ready: string | null;
  /** The last thing worth telling: that one is being made, and how it ended. */
  said: string;
}

export const READY = "The Retrospective is ready.";
const MAKING = "The Retrospective is being made.";
const CANCELLED = "The Retrospective was cancelled. Nothing was kept.";
const LOST = "The Retrospective stopped before it was finished. Nothing was kept.";

/** The one being made. A report that is there already is made, whatever else is still said of it. */
const madeNow = ({ reports, latest }: RunRetrospectives): RetrospectiveProgress | undefined =>
  latest?.state === "running" && !reports.some((r) => r.id === latest.id) ? latest : undefined;

/** The view once the server has said how it stands: at first, after each change and when the stream opens again. */
export function followed(view: RetrospectiveView | undefined, known: RunRetrospectives): RetrospectiveView {
  const { reports, latest } = known;
  const making = madeNow(known);
  const has = (id: string | null) => reports.some((r) => r.id === id);
  // Whoever reads a report goes on reading it; whoever waits gets the new one.
  const open = view && has(view.open) ? view.open : making ? null : (reports[0]?.id ?? null);
  if (!view) return { known, open, ready: null, said: "" };

  const before = madeNow(view.known);
  const made = reports.find((r) => !view.known.reports.some((old) => old.id === r.id));
  const ready = made?.id ?? view.ready;
  let { said } = view;
  if (made) said = READY;
  else if (making && making.id !== before?.id) said = MAKING;
  else if (before && !making) said = latest?.id !== before.id ? LOST : latest.state === "cancelled" ? CANCELLED : "";
  return { known, open, ready: ready !== open && has(ready) ? ready : null, said };
}

/** Opens a report, or with null waits for the one being made. */
export const waitFor = (view: RetrospectiveView, open: string | null): RetrospectiveView => ({
  ...view,
  open,
  ready: view.ready === open ? null : view.ready,
});

/** Waits for the one just started, unless what came of it is known already. */
export function waitForNew(view: RetrospectiveView, id: string): RetrospectiveView {
  const { reports, latest } = view.known;
  if (reports.some((r) => r.id === id)) return waitFor(view, id);
  return latest?.id === id && latest.state !== "running" ? view : waitFor(view, null);
}

export const viewOf = ({ known, open, ready, said }: RetrospectiveView) => ({
  reports: known.reports,
  making: madeNow(known),
  /** The last one that came to nothing, until another is started. */
  ended: known.latest && known.latest.state !== "running" ? known.latest : undefined,
  open,
  ready,
  said,
});
