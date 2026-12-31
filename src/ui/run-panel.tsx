import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { QuestionOutcome, RunEvent, RunPause, RunRecord } from "../engine/index.js";
import { lastingContextOf } from "../engine/bound-shape.js";
import { handedOn } from "../engine/output-fields.js";
import type { StepStatus } from "../engine/run-state.js";
import { joined } from "../engine/text.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { AnswerImages } from "./answer-images.js";
import { Composer } from "./composer.js";
import { modelLabel, when } from "./format.js";
import { CallDetails, Markdown, Readable } from "./readable.js";
import {
  wayTaken,
  callsLabel,
  foldCalls,
  placeOfEvent,
  runFeed,
  type CallType,
  type EventPlace,
  type FeedCall,
  type FeedCalls,
  type FeedItem,
  type FeedReasoning,
  type FeedSection,
} from "./run-feed.js";
import { resumable, stepsGoingOn, type RunModel, type Wait } from "./run-model.js";
import { useFollow } from "./feed-panel.js";
import { STEP_STATUS } from "./step-status.js";
import { startsStructured, structured } from "./structured-text.js";
import { useAttachments } from "./use-attachments.js";
import type { RunActions } from "./use-run.js";

const ICONS = {
  skill: "M4 5a2 2 0 012-2h14v15H6a2 2 0 00-2 2zM4 20a2 2 0 002 2h14",
  tool: "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4L15 12l-3-3z",
  mcp: "M9 2v6M15 2v6M6 8h12v3a6 6 0 01-12 0zM12 17v5",
  failed: "M12 3a9 9 0 100 18 9 9 0 000-18zM8.5 8.5l7 7M15.5 8.5l-7 7",
};
const TYPES: Record<CallType, string> = { skill: "Skill", tool: "Tool", mcp: "MCP tool" };
/** Why a closed question has no answer. */
const UNANSWERED: Record<Exclude<QuestionOutcome, "answered">, string> = {
  "no-operator": "Not answered: no Operator was available",
  cancelled: "Not answered: the Run was cancelled",
  refused: "Not asked: the Step had already been told no Operator was available",
};

/** A Step picked on the graph, which means its latest visit, or one visit of it, by the key of its section. */
export interface PickedStep {
  step: string;
  key?: string;
  /** The event a finding rests on, by its place in the Run's record: what shows it is marked. */
  event?: number;
}

/** What a finding of a Retrospective rests on, where the panel shows it. The focus is moved here. */
function Marked({ children }: { children?: ReactNode }) {
  return (
    <div className="feed-evidence" tabIndex={-1}>
      <p className="feed-evidence-name">{children ? "Evidence" : "Evidence: this visit"}</p>
      {children}
    </div>
  );
}

/** Whether a fold of the feed is open, by its key, and what opens and closes it. */
interface Folds {
  isOpen(key: string): boolean;
  onToggle(key: string): void;
  /** One has opened or closed, and the feed has its new height. */
  onToggled(): void;
}

/** One line of the feed that opens to more. The panel says whether it is open, so that it stays so wherever it goes. */
function Fold({
  id,
  folds,
  summary,
  failed,
  children,
}: {
  id: string;
  folds: Folds;
  summary: ReactNode;
  failed?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="feed-fold" open={folds.isOpen(id)} onToggle={folds.onToggled}>
      <summary
        className="feed-call"
        data-failed={failed || undefined}
        onClick={(e) => {
          // The panel says whether it is open, or the browser would change it a second time.
          e.preventDefault();
          folds.onToggle(id);
        }}
      >
        {summary}
      </summary>
      {children}
    </details>
  );
}

/** One skill load or tool call. A tool call opens to what it was given and what it answered. */
function Call({ call: { type, name, failed, ran }, id, folds }: { call: FeedCall; id: string; folds: Folds }) {
  const line = (
    <>
      <svg
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        role="img"
        aria-label={failed ? `${TYPES[type]} failed` : TYPES[type]}
      >
        <path d={ICONS[failed ? "failed" : type]} />
      </svg>
      <span className="feed-call-name">{name}</span>
      {ran?.what && <code className="feed-call-what">{ran.what}</code>}
    </>
  );
  if (!ran)
    return (
      <p className="feed-call" data-failed={failed || undefined}>
        {line}
      </p>
    );
  return (
    <Fold id={id} folds={folds} summary={line} failed={failed}>
      <CallDetails tool={ran.tool} args={ran.args} result={ran.result} />
    </Fold>
  );
}

function Calls({ calls, id, folds }: { calls: FeedCall[]; id: string; folds: Folds }) {
  return (
    <Fold id={id} folds={folds} summary={callsLabel(calls)}>
      <div className="feed-calls">
        {calls.map((call) => (
          <Call key={call.n} call={call} id={`${id}:${call.n}`} folds={folds} />
        ))}
      </div>
    </Fold>
  );
}

/**
 * One block of the model's reasoning, folded to its name or open in full. A screen reader is not told of the text as it
 * streams: it is there to be read, like the rest of the feed.
 */
function Reasoning({ text, id, folds }: { text: string; id: string; folds: Folds }) {
  return (
    <Fold id={id} folds={folds} summary="Reasoning">
      {folds.isOpen(id) && (
        <div className="feed-reasoning" aria-live="off">
          <Markdown text={text} />
        </div>
      )}
    </Fold>
  );
}

function Item({
  item,
  id,
  folds,
  writing,
  over,
  imageUrl,
}: {
  item: FeedItem | FeedCalls;
  /** What tells it apart in the whole feed. */
  id: string;
  folds: Folds;
  writing: boolean;
  /** The Run has finished. */
  over: boolean;
  imageUrl: (image: string) => string;
}) {
  if (item.kind === "calls") return <Calls calls={item.calls} id={id} folds={folds} />;
  if (item.kind === "call") return <Call call={item} id={id} folds={folds} />;
  if (item.kind === "reasoning") return <Reasoning text={item.text} id={id} folds={folds} />;
  if (item.kind === "reply") {
    // Fields can be read only once they are all there; until then they would show as raw JSON.
    if (writing && startsStructured(item.text) && !structured(item.text))
      return <p className="feed-note">Writing its fields…</p>;
    return <Readable text={item.text} />;
  }
  if (item.kind === "note") return <p className="feed-note">{item.text}</p>;
  // A question still waiting is pinned at the bottom of the panel; it joins the feed once closed.
  return item.outcome ? (
    <div className="feed-question">
      <Markdown text={item.question} />
      <div className="feed-answer">
        {item.outcome === "answered" ? item.answer : UNANSWERED[item.outcome]}
        {item.images && <AnswerImages urls={item.images.map((image) => imageUrl(image.id))} over={over} />}
      </div>
    </div>
  ) : null;
}

/** How a visit's status is named and drawn: as on the graph, but for two. `look` is the status it takes its colour from. */
const VISIT_STATUS: Record<FeedSection["status"], { label: string; icon: string; look?: StepStatus }> = {
  ...STEP_STATUS,
  // The box at the foot of the panel says what for.
  waiting: { ...STEP_STATUS.waiting, label: "Waiting" },
  stopped: { ...STEP_STATUS["not-started"], label: "Stopped", look: "not-started" },
};

function StatusMark({ status }: { status: FeedSection["status"] }) {
  const { label, icon, look = status } = VISIT_STATUS[status];
  return (
    <span className={`feed-status status-${look}`}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
        <path d={icon} />
      </svg>
      {label}
    </span>
  );
}

/** Whether a Step has a Kept Context of its own. In a Context Bound, its context holds what other Steps did too. */
const ownContext = (workflow: Workflow | null | undefined, step: string) =>
  !!workflow && lastingContextOf(workflow, step)?.steps.length === 1;

const itemKey = ({ key }: { key: string }, { n }: { n: number }) => `${key}:item:${n}`;

/** The question a Step waits on, with its answer field. */
function Question({
  asked: { step, question, questionId, noImages },
  hidden,
  actions,
}: {
  asked: Extract<RunEvent, { type: "question-asked" }>;
  hidden: boolean;
  actions: RunActions;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const { attachments, toSend, refuse } = useAttachments(noImages);
  const empty = text.trim() === "" && attachments.images.length === 0;
  // Once sent, the question closes and this goes with it. A refused Answer is kept as it was, to be put right.
  async function send() {
    if (empty || sending) return;
    setSending(true);
    const { sent, refused } = await actions.answer(text, await toSend(), questionId);
    if (sent) setText("");
    refuse(refused ?? null);
    setSending(false);
  }
  return (
    <section aria-label="Waiting for your answer" className="feed-panel-pinned run-panel-waiting" hidden={hidden}>
      <h3 tabIndex={-1}>Waiting for your answer: {step}</h3>
      <div className="feed-panel-reading">
        <Markdown text={question} />
      </div>
      <Composer
        label="Answer"
        placeholder="Your answer (Shift+Enter for a new line)"
        value={text}
        onChange={setText}
        onSend={() => void send()}
        attachments={attachments}
      >
        <button type="button" className="primary" onClick={() => void send()} disabled={empty || sending}>
          Send answer
        </button>
      </Composer>
    </section>
  );
}

/** The Step Output a paused Run waits on, with Approve and Reject. */
function Approval({
  pause: { step, output, to = [] },
  workflow,
  hidden,
  actions,
}: {
  pause: Extract<RunPause, { kind: "approval" }>;
  /** The Workflow the Run used, if it can be read back: it says whether the Output is a set of Output Fields. */
  workflow?: Workflow | null;
  hidden: boolean;
  actions: RunActions;
}) {
  const [comment, setComment] = useState("");
  const source = workflow?.steps.find((s) => s.id === step);
  const next = to.length === 1 ? to[0] : undefined;
  const hasFields = !!source?.output.fields.length;
  // Undefined when a Step is handed everything.
  const handed = (target: string) => (workflow ? handedOn(workflow, step, target) : undefined);
  const narrowed = next ? handed(next) : undefined;
  return (
    <section aria-label="Pending approval" className="feed-panel-pinned run-panel-waiting" hidden={hidden}>
      <h3 tabIndex={-1}>Approve the Output of {step}?</h3>
      <p>
        {to.length > 0 ? `Approve and the Run goes on to ${joined(to)}.` : "Approve and the Run goes on."} Reject and{" "}
        {step} runs again with your comment.
      </p>
      <div className="feed-panel-reading" role="group" aria-label={`Output awaiting approval from ${step}`}>
        <Readable text={output} handedOn={narrowed} />
      </div>
      {hasFields && next && (
        <p>
          {!narrowed
            ? `${next} receives all of it.`
            : narrowed.length === 0
              ? `${next} receives none of it.`
              : `${next} receives only the fields marked (handed on).`}
        </p>
      )}
      {hasFields && to.length > 1 && (
        <p>
          {to
            .map((target) => {
              const fields = handed(target);
              return `${target} receives ${!fields ? "all of it" : fields.length === 0 ? "none of it" : `only ${joined(fields)}`}.`;
            })
            .join(" ")}
        </p>
      )}
      <Composer label="Comment (required to reject)" value={comment} onChange={setComment}>
        <button
          type="button"
          onClick={() => void actions.reject(step, comment).then((ok) => ok && setComment(""))}
          disabled={comment.trim() === ""}
        >
          Reject
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => void actions.approve(step).then((ok) => ok && setComment(""))}
        >
          Approve
        </button>
      </Composer>
    </section>
  );
}

/** A Step in a Parallel Path that a limit or its last attempt stopped, with Resume. */
function Stopped({
  pause,
  hidden,
  actions,
}: {
  pause: Exclude<RunPause, { kind: "approval" }>;
  hidden: boolean;
  actions: RunActions;
}) {
  return (
    <section aria-label="Paused Step" className="feed-panel-pinned run-panel-waiting" hidden={hidden}>
      <h3 tabIndex={-1}>Resume {pause.step}?</h3>
      <div className="feed-panel-reading">
        <p>
          Paused: {pause.reason}
          {pause.kind === "limit" && pause.resetsAt && ` (the limit resets ${when(pause.resetsAt)})`}
        </p>
      </div>
      <div className="feed-panel-actions">
        <button type="button" className="primary" onClick={() => void actions.resume(pause.step)}>
          Resume
        </button>
      </div>
    </section>
  );
}

const DECIDED = {
  approved: "Approved. The Run goes on from it",
  rejected: "Rejected. It runs again with your comment",
  resumed: "Resumed. It runs again",
};

/** What was decided and waits for the other Parallel Paths, and for which of them. */
function Held({ model }: { model: RunModel }) {
  const { decided, waits } = model;
  const asking = waits.flatMap((w) => (w.kind === "question" ? [w.step] : []));
  const working = stepsGoingOn(model).filter((step) => !asking.includes(step));
  const verb = (steps: string[]) => (steps.length === 1 ? "is" : "are");
  const why = [
    ...(working.length > 0 ? [`${joined(working)} ${verb(working)} still working`] : []),
    ...(asking.length > 0 ? [`${joined(asking)} ${verb(asking)} waiting for your answer`] : []),
  ].join(", and ");
  // The region is always there, so that what comes into it is announced.
  return (
    <div role="status" className={decided.length > 0 ? "run-panel-held" : undefined}>
      {decided.map(({ step, decision }) => (
        <p key={step}>
          <strong>{step}:</strong> {DECIDED[decision]} once no other Parallel Path is running{why && `: ${why}`}.
        </p>
      ))}
    </div>
  );
}

/**
 * What waits on the Operator, one at a time, the longest wait first. All stay rendered, so that what is being written
 * for one is still there after a look at another.
 */
function Waits({
  waits,
  first,
  workflow,
  actions,
}: {
  waits: Wait[];
  /** The Step whose wait is shown to begin with, if it waits. */
  first?: string;
  workflow?: Workflow | null;
  actions: RunActions;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  // The events arrive one by one, so it may not wait yet: it is looked for until the Operator turns to one themselves.
  const [looking, setLooking] = useState(true);
  const sought = looking ? waits.find((w) => w.step === first)?.key : undefined;
  const at = Math.max(
    0,
    waits.findIndex((w) => w.key === (sought ?? chosen)),
  );
  const shown = waits[at]?.key;
  // What was shown stays so while the Operator is at it, also when something else is decided elsewhere.
  if (shown !== undefined && chosen !== shown) setChosen(shown);
  const box = useRef<HTMLDivElement>(null);
  /** The wait that has the focus. Deciding it takes that with it, and the focus goes on to the next. */
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    const lost = focused.current !== null && !waits.some((w) => w.key === focused.current);
    if (!lost) return;
    focused.current = null;
    if (document.activeElement === document.body)
      box.current?.querySelector<HTMLElement>(":scope > section:not([hidden]) > h3")?.focus();
  }, [waits]);
  const move = (by: number) => {
    setChosen(waits[(at + by + waits.length) % waits.length]!.key);
    setLooking(false);
  };
  const turnedTo = () => {
    focused.current = shown ?? null;
    setLooking(false);
  };
  return (
    <div
      className="run-panel-all-waits"
      ref={box}
      onFocus={turnedTo}
      onBlur={({ relatedTarget, currentTarget }) => {
        // Without a target, what had the focus may be gone.
        if (relatedTarget && !currentTarget.contains(relatedTarget)) focused.current = null;
      }}
    >
      {waits.length > 1 && (
        <div role="group" aria-label="What waits for you" className="run-panel-waits">
          <p role="status">
            {at + 1} of {waits.length}
            <span className="visually-hidden"> waiting for you: {waits[at]!.step}</span>
          </p>
          <button type="button" aria-label="Previous that waits" onClick={() => move(-1)}>
            Previous
          </button>
          <button type="button" aria-label="Next that waits" onClick={() => move(1)}>
            Next
          </button>
        </div>
      )}
      {waits.map((wait) => {
        const { key } = wait;
        const common = { hidden: key !== shown, actions };
        if (wait.kind === "question") return <Question key={key} asked={wait.question} {...common} />;
        return wait.pause.kind === "approval" ? (
          <Approval key={key} pause={wait.pause} workflow={workflow} {...common} />
        ) : (
          <Stopped key={key} pause={wait.pause} {...common} />
        );
      })}
    </div>
  );
}

function Output({ section }: { section: FeedSection }) {
  return (
    <details className="feed-output" open>
      <summary>Output</summary>
      <div role="group" aria-label={`Output of ${section.name}`}>
        <Readable text={section.output!} />
      </div>
    </details>
  );
}

/** Which way the Run went on after a Step, after its Output. */
function WayNote({ text }: { text?: string }) {
  return text ? <p className="feed-note">{text}</p> : null;
}

/**
 * The Run panel: what each Step says and does as it happens, and what the Run waits on from the
 * Operator. It follows the newest text until the Operator scrolls away from it.
 */
export function RunPanel({
  model,
  picked,
  shown = true,
  actions,
  workflow,
  models,
  waitsAt,
  imageUrl = () => "",
  children,
}: {
  model: RunModel;
  /** The Step whose wait is shown first, when several wait. Without it, the longest wait is. */
  waitsAt?: string;
  workflow?: Workflow | null;
  /** What each Step ran on, from the Run's record. Absent for Runs recorded before Model Profiles. */
  models?: RunRecord["models"];
  /** The latest Step or visit picked: its section is opened and scrolled to. */
  picked: PickedStep | null;
  /** Whether the panel is in view: it can stay rendered while it is not. */
  shown?: boolean;
  actions: RunActions;
  /** Where an image of one of the Run's Answers is served. */
  imageUrl?: (image: string) => string;
  /** What else is worth knowing about the Run, shown after its Steps. */
  children?: ReactNode;
}) {
  const sections = runFeed(model);
  // Outside a Parallel Path a Step is resumed from beside the Run's name.
  const waits = model.waits.filter((w) => !resumable(w) || (w.kind === "pause" && w.inPath));
  /** The sections, calls and blocks of reasoning the Operator opened or closed, against their own default. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const { ref: feed, following, setFollowing, onScroll } = useFollow();
  const followingNow = useRef(following);
  useLayoutEffect(() => {
    followingNow.current = following;
  });
  /** The section to scroll to once it has rendered. */
  const [jumpTo, setJumpTo] = useState<string | null>(null);

  // A Step or visit newly picked is opened and scrolled to. Adjusted while rendering, as React advises for state that
  // follows a changed prop.
  const [seen, setSeen] = useState<typeof picked>(null);
  const evidence = picked?.event === undefined ? undefined : placeOfEvent(sections, picked.event);
  /** Whether it is this item of the visit, its Output, or with neither the visit itself. */
  const isEvidence = (s: FeedSection, item?: EventPlace["item"]) => evidence?.key === s.key && evidence.item === item;
  if (picked !== seen) {
    setSeen(picked);
    const key =
      evidence?.key ?? sections.findLast((x) => (picked?.key ? x.key === picked.key : x.step === picked?.step))?.key;
    if (key) {
      setFollowing(false);
      // A call that is opened leaves the fold it was in.
      const item = typeof evidence?.item === "number" ? { [itemKey({ key }, { n: evidence.item })]: true } : {};
      setChosen({ ...chosen, [key]: true, ...item });
      setJumpTo(key);
    }
  }

  /** The evidence the focus went to, once: not when the panel opens on evidence followed before, or is returned to. */
  const focused = useRef(picked);
  // Also when the panel comes back into view, if it was picked meanwhile.
  useLayoutEffect(() => {
    if (!jumpTo || !shown || followingNow.current) return;
    const marked = feed.current?.querySelector<HTMLElement>(".feed-evidence");
    if (!marked) {
      feed.current?.querySelector(`[data-key="${CSS.escape(jumpTo)}"]`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (focused.current !== seen) {
      focused.current = seen;
      const output = marked.querySelector<HTMLDetailsElement>(":scope > .feed-output");
      if (output) output.open = true;
      marked.focus({ preventScroll: true });
    }
    marked.scrollIntoView({ block: "start" });
  }, [feed, jumpTo, seen, shown]);

  // While the Operator reads back, a Step or reasoning that finishes stays open: closing it would move the text under
  // their eyes.
  const [held, setHeld] = useState<string[]>([]);
  const isOpen = ({ key, open }: { key: string; open: boolean }) => chosen[key] ?? (open || held.includes(key));
  const callsKey = (s: FeedSection, first: FeedCall) => `${s.key}:calls:${first.n}`;
  const block = (s: FeedSection, item: FeedReasoning) => ({ key: itemKey(s, item), open: item.streaming });
  if (following && held.length > 0) setHeld([]);
  const unheld = following
    ? []
    : sections
        .flatMap((s) => [s, ...s.items.filter((i) => i.kind === "reasoning").map((i) => block(s, i))])
        .filter(({ key, open }) => open && !held.includes(key));
  if (unheld.length > 0) setHeld([...held, ...unheld.map(({ key }) => key)]);

  // Calls are not folded then either: only the folds that were there when they turned back are. A call they opened, or
  // opened and closed, stands on its own from then on.
  const [folded, setFolded] = useState<string[]>([]);
  const layout = (s: FeedSection) =>
    foldCalls(
      s.items,
      (call) => itemKey(s, call) in chosen,
      (first) => following || folded.includes(callsKey(s, first)),
    ).map((item) => ({ item, key: item.kind === "calls" ? callsKey(s, item.calls[0]!) : itemKey(s, item) }));
  const laidOut = sections.map(layout);
  if (following) {
    const now = laidOut.flatMap((items) => items.filter(({ item }) => item.kind === "calls").map(({ key }) => key));
    if (now.join() !== folded.join()) setFolded(now);
  }

  const streaming = new Set(
    sections.flatMap((s) => s.items.flatMap((i) => (i.kind === "reasoning" && i.streaming ? [itemKey(s, i)] : []))),
  );
  const folds: Folds = {
    isOpen: (key) => isOpen({ key, open: streaming.has(key) }),
    onToggle(key) {
      const open = !folds.isOpen(key);
      // Opened to be read from its top, so the feed doesn't jump to its end; `onScroll` then says where the feed stands.
      if (open) setFollowing(false);
      setChosen({ ...chosen, [key]: open });
    },
    onToggled: onScroll,
  };
  return (
    <aside aria-label="Run panel" className="feed-panel">
      {/* `nokey`: the canvas pans on Space, and would take that key from the folds. */}
      <div className="feed-panel-feed nokey" ref={feed} onScroll={onScroll}>
        <ol aria-label="Steps">
          {sections.map((s, at) => (
            <li key={s.key} data-key={s.key}>
              <button
                type="button"
                className="feed-step"
                aria-expanded={isOpen(s)}
                onClick={() => setChosen({ ...chosen, [s.key]: !isOpen(s) })}
              >
                <span>{s.name}</span>
                <StatusMark status={s.status} />
              </button>
              {isOpen(s) && (
                <div className="feed-body">
                  {isEvidence(s) && <Marked />}
                  {models?.[s.step] && <p className="feed-model">{modelLabel(models[s.step]!)}</p>}
                  {s.continues && (
                    <p className="feed-continues">
                      Continues the context of{" "}
                      {s.continues === s.step && ownContext(workflow, s.step)
                        ? "its own earlier Visits"
                        : `Step ${s.continues}`}
                    </p>
                  )}
                  {laidOut[at]!.map(({ item, key }, i, all) => {
                    const shownItem = (
                      <Item
                        key={key}
                        id={key}
                        item={item}
                        folds={folds}
                        writing={s.replying && i === all.length - 1}
                        over={!!model.finished}
                        imageUrl={imageUrl}
                      />
                    );
                    return item.kind !== "calls" && isEvidence(s, item.n) ? (
                      <Marked key={key}>{shownItem}</Marked>
                    ) : (
                      shownItem
                    );
                  })}
                  {s.output !== undefined &&
                    (isEvidence(s, "output") ? (
                      <Marked>
                        <Output section={s} />
                      </Marked>
                    ) : (
                      <Output section={s} />
                    ))}
                  <WayNote text={wayTaken(workflow, sections, at)} />
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="run-panel-notices">{children}</div>
      </div>
      {!following && (
        <button type="button" className="feed-panel-latest" onClick={() => setFollowing(true)}>
          Jump to latest
        </button>
      )}
      <Held model={model} />
      <Waits waits={waits} first={waitsAt} workflow={workflow} actions={actions} />
    </aside>
  );
}
