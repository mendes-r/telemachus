import { useEffect, useState, useSyncExternalStore } from "react";
import { sameName } from "../engine/model-profile.js";
import { api, ApiError } from "./api.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { readChoice, RETROSPECTIVE_CHOICE, writeChoice } from "./model-profile-choice.js";
import { pickedOrFirstUsable } from "./model-profile-options.js";
import { followRetrospectives } from "./retrospective-follower.js";
import { followed, viewOf, waitFor, waitForNew, type RetrospectiveView } from "./retrospective-view.js";
import { useModelProfiles } from "./use-live-data.js";

const choiceListeners = new Set<() => void>();
/** Holds the choice when the browser's storage is blocked. */
let picked: string | undefined;
/** The Model Profile this browser picked for Retrospectives, apart from the Guide's. */
export const retrospectiveChoice = {
  get: () => picked ?? readChoice(RETROSPECTIVE_CHOICE),
  set(name: string) {
    picked = name;
    writeChoice(RETROSPECTIVE_CHOICE, name);
    for (const l of [...choiceListeners]) l();
  },
  rename(from: string, to: string) {
    if (sameName(retrospectiveChoice.get(), from)) retrospectiveChoice.set(to);
  },
  subscribe(listener: () => void) {
    choiceListeners.add(listener);
    return () => void choiceListeners.delete(listener);
  },
};

/** A question being written about a Run. `asked` is the Retrospective it was sent with. */
interface Draft {
  text: string;
  asked?: string;
}
/** Kept while the page is open, as closing the band takes the tab with it. By Run. */
const drafts = new Map<string, Draft>();
/** The failed Retrospectives whose Notice was dismissed. */
const dismissed = new Set<string>();

/**
 * One Run's Retrospectives: followed while `on`, and what can be done with them. The same Run for as long as it is
 * rendered.
 */
export function useRetrospectives(runId: string, on: boolean) {
  const [view, setView] = useState<RetrospectiveView>();
  useEffect(
    () =>
      on
        ? followRetrospectives(api.runs.retrospectives, runId, (known) => setView((v) => followed(v, known)))
        : undefined,
    [runId, on],
  );
  const shown = view && viewOf(view);

  const profiles = useModelProfiles();
  const choice = pickedOrFirstUsable(
    profiles,
    useSyncExternalStore(retrospectiveChoice.subscribe, retrospectiveChoice.get),
  );

  const [draft, keepDraft] = useState(() => drafts.get(runId));
  const setDraft = (next: Draft | undefined) => {
    if (next) drafts.set(runId, next);
    else drafts.delete(runId);
    keepDraft(next);
  };
  // What was asked is answered once its report is there. After a failure or a cancel, it is still in the form.
  const answered = !!draft?.asked && !!shown?.reports.some((r) => r.id === draft.asked);
  /** Whether the form was opened or closed, until the next one is started. */
  const [asking, setAsking] = useState<boolean | null>(null);
  if (answered) keepDraft(undefined);
  if ((answered || shown?.making) && asking !== null) setAsking(null);
  useEffect(() => {
    if (!draft) drafts.delete(runId);
  }, [draft, runId]);
  const question = (answered ? undefined : draft?.text) ?? shown?.ended?.question ?? "";

  // With no report there is nothing else to show. Once open it stays so, also when its text is cleared.
  const formOpen = !!shown && (shown.reports.length === 0 || (asking ?? (!!shown.ended || question !== "")));
  if (formOpen && !answered && !shown.making && asking === null) setAsking(true);

  const [starting, setStarting] = useState(false);
  /** Why a start, a cancel or a deletion was refused. */
  const [refused, setRefused] = useState<Failure | null>(null);
  const [, redraw] = useState(0);

  /** Does what the server is asked. Refused with one of `expected`, the stream already tells what is the case. */
  async function act(action: () => Promise<unknown>, expected: string) {
    setRefused(null);
    try {
      await action();
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== expected) setRefused(failureOf(e));
    }
  }

  const { ended } = shown ?? {};
  return {
    /** Undefined until the server has said how it stands. */
    shown,
    choice,
    choose: retrospectiveChoice.set,
    question,
    setQuestion: (text: string) => setDraft({ text }),
    formOpen,
    toggleForm: () => setAsking(!formOpen),
    starting,
    async start() {
      if (starting || !choice) return;
      setStarting(true);
      const asked = question.trim();
      await act(async () => {
        const { id } = await api.runs.retrospectives.start(runId, {
          model: choice,
          ...(asked ? { question: asked } : {}),
        });
        setDraft({ text: question, asked: id });
        setView((v) => v && waitForNew(v, id));
      }, "retrospective-active");
      setStarting(false);
    },
    cancel: () => act(() => api.runs.retrospectives.cancel(runId), "retrospective-not-active"),
    remove: (id: string) => act(() => api.runs.retrospectives.remove(runId, id), "unknown-retrospective"),
    open: (id: string | null) => setView((v) => v && waitFor(v, id)),
    refused,
    dismissRefused: () => setRefused(null),
    /** The last one, if it failed and its Notice wasn't dismissed. */
    failed: ended?.state === "failed" && !dismissed.has(ended.id) ? ended : undefined,
    dismissFailed() {
      if (ended) dismissed.add(ended.id);
      redraw((n) => n + 1);
    },
  };
}
