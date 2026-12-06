import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { runFeed, type CallType, type FeedItem, type FeedSection } from "./run-feed.js";
import type { RunModel } from "./run-model.js";
import type { RunActions } from "./use-run.js";

const ICONS = {
  skill: "M4 5a2 2 0 012-2h14v15H6a2 2 0 00-2 2zM4 20a2 2 0 002 2h14",
  tool: "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4L15 12l-3-3z",
  mcp: "M9 2v6M15 2v6M6 8h12v3a6 6 0 01-12 0zM12 17v5",
  failed: "M12 3a9 9 0 100 18 9 9 0 000-18zM8.5 8.5l7 7M15.5 8.5l-7 7",
};
const MIN_WIDTH = 240;
const WIDTH_KEY = "telemachus.runPanelWidth";
/** As wide as it can get without reaching the mode switch in the middle of the window. */
const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth / 2 - 150);
const clamp = (width: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, width)));

/** The panel's width, which the Operator drags and the browser remembers. */
function usePanelWidth() {
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(WIDTH_KEY)) || MIN_WIDTH));
  const set = (next: number) => {
    setWidth(clamp(next));
    localStorage.setItem(WIDTH_KEY, String(clamp(next)));
  };
  return [width, set] as const;
}

/** The panel's left edge: drag it, or use the arrow keys, to widen or narrow the panel. */
function ResizeHandle({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  return (
    <div
      className="run-panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Run panel"
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={Math.round(maxWidth())}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onResize(window.innerWidth - e.clientX);
      }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? 20 : e.key === "ArrowRight" ? -20 : 0;
        if (!step) return;
        e.preventDefault();
        onResize(width + step);
      }}
    />
  );
}

const TYPES: Record<CallType, string> = { skill: "Skill", tool: "Tool", mcp: "MCP tool" };

function Item({ item }: { item: FeedItem }) {
  if (item.kind === "reply") return <p className="feed-reply">{item.text}</p>;
  if (item.kind === "note") return <p className="feed-note">{item.text}</p>;
  // A question still waiting is pinned at the bottom of the panel; it joins the feed once closed.
  if (item.kind === "question")
    return item.outcome ? (
      <div className="feed-question">
        <p>{item.question}</p>
        <p className="feed-answer">{item.outcome === "answered" ? item.answer : `(${item.outcome})`}</p>
      </div>
    ) : null;
  return (
    <p className="feed-call" data-failed={item.failed || undefined}>
      <svg
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        role="img"
        aria-label={item.failed ? `${TYPES[item.type]} failed` : TYPES[item.type]}
      >
        <path d={ICONS[item.failed ? "failed" : item.type]} />
      </svg>
      <span>{item.name}</span>
    </p>
  );
}

/** The question a Step waits on, with its answer field. */
function Question({ step, question, actions }: { step: string; question: string; actions: RunActions }) {
  const [text, setText] = useState("");
  const send = () => void actions.answer(text).then((ok) => ok && setText(""));
  return (
    <section aria-label="Waiting for the Operator" className="run-panel-waiting">
      <h3>Waiting for the Operator: {step}</h3>
      <p>{question}</p>
      <textarea
        aria-label="Answer"
        placeholder="Your answer (Shift+Enter for a new line)"
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (text.trim() !== "") send();
        }}
      />
      <div className="run-panel-actions">
        <button type="button" onClick={send} disabled={text.trim() === ""}>
          Send answer
        </button>
      </div>
    </section>
  );
}

/** The Step Output a paused Run waits on, with Approve and Reject. */
function Approval({ step, output, actions }: { step: string; output: string; actions: RunActions }) {
  const [comment, setComment] = useState("");
  return (
    <section aria-label="Pending approval" className="run-panel-waiting">
      <h3>Pending approval: {step}</h3>
      <pre aria-label={`Output awaiting approval from ${step}`}>{output}</pre>
      <textarea
        aria-label="Comment (required to reject)"
        placeholder="Comment (required to reject)"
        rows={4}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="run-panel-actions">
        <button type="button" onClick={() => void actions.approve().then((ok) => ok && setComment(""))}>
          Approve
        </button>
        <button
          type="button"
          onClick={() => void actions.reject(comment).then((ok) => ok && setComment(""))}
          disabled={comment.trim() === ""}
        >
          Reject
        </button>
      </div>
    </section>
  );
}

/**
 * The panel beside a Run's graph: what each Step says and does as it happens, and what the Run waits on from the
 * Operator. It follows the newest text until the Operator scrolls away from it.
 */
export function RunPanel({
  model,
  picked,
  actions,
  children,
}: {
  model: RunModel;
  /** The latest click on a Step of the graph: its latest section is opened and scrolled to. */
  picked: { step: string } | null;
  actions: RunActions;
  /** What else is worth knowing about the Run, shown after its Steps. */
  children?: ReactNode;
}) {
  const sections = runFeed(model);
  const [width, setWidth] = usePanelWidth();
  const { question, pending } = model;
  const [hidden, setHidden] = useState(false);
  /** The sections the Operator opened or closed, against their own default. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [following, setFollowing] = useState(true);
  const feed = useRef<HTMLDivElement>(null);
  /** The section to scroll to once it has rendered. */
  const [jumpTo, setJumpTo] = useState<string | null>(null);

  // Something new to answer or approve brings a hidden panel back, and a Step newly picked on the graph is opened and
  // scrolled to. Both are adjusted while rendering, as React advises for state that follows a changed prop.
  const waiting = question
    ? `question:${question.questionId ?? question.askedAt}`
    : pending
      ? `approval:${pending.step}:${model.events.indexOf(pending)}`
      : null;
  const [seen, setSeen] = useState<{ waiting: string | null; picked: typeof picked }>({ waiting: null, picked: null });
  if (waiting !== seen.waiting || picked !== seen.picked) {
    setSeen({ waiting, picked });
    if (waiting && waiting !== seen.waiting) setHidden(false);
    const key = picked !== seen.picked ? sections.findLast((x) => x.step === picked?.step)?.key : undefined;
    if (key) {
      setHidden(false);
      setFollowing(false);
      setChosen({ ...chosen, [key]: true });
      setJumpTo(key);
    }
  }

  useLayoutEffect(() => {
    const el = feed.current;
    if (!el) return;
    if (following) el.scrollTop = el.scrollHeight;
  });
  useLayoutEffect(() => {
    if (jumpTo) feed.current?.querySelector(`[data-key="${CSS.escape(jumpTo)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [jumpTo, seen.picked]);

  if (hidden)
    return (
      <aside aria-label="Run panel" className="run-panel hidden">
        <button type="button" aria-label="Show Run panel" onClick={() => setHidden(false)}>
          ‹
        </button>
      </aside>
    );

  const isOpen = (s: FeedSection) => chosen[s.key] ?? s.open;
  return (
    <aside aria-label="Run panel" className="run-panel" style={{ width }}>
      <ResizeHandle width={width} onResize={setWidth} />
      <header>
        <h3>Steps</h3>
        <button type="button" aria-label="Hide Run panel" onClick={() => setHidden(true)}>
          ›
        </button>
      </header>
      <div
        className="run-panel-feed"
        ref={feed}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
      >
        <ol aria-label="Steps">
          {sections.map((s) => (
            <li key={s.key} data-key={s.key}>
              <button
                type="button"
                className="feed-step"
                aria-expanded={isOpen(s)}
                onClick={() => setChosen({ ...chosen, [s.key]: !isOpen(s) })}
              >
                {s.name}
              </button>
              {isOpen(s) && (
                <div className="feed-body">
                  {s.items.map((item, i) => (
                    <Item key={i} item={item} />
                  ))}
                  {s.reasoning && (
                    <div className="feed-reasoning" aria-label="Reasoning">
                      <p>{s.reasoning}</p>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="run-panel-notices">{children}</div>
      </div>
      {!following && (
        <button type="button" className="run-panel-latest" onClick={() => setFollowing(true)}>
          Jump to latest
        </button>
      )}
      {pending ? (
        <Approval step={pending.step} output={pending.output} actions={actions} />
      ) : (
        question && (
          <Question
            key={question.questionId ?? question.askedAt}
            step={question.step}
            question={question.question}
            actions={actions}
          />
        )
      )}
    </aside>
  );
}
