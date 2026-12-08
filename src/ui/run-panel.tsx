import { useLayoutEffect, useState, type ReactNode } from "react";
import { runFeed, type CallType, type FeedItem, type FeedSection } from "./run-feed.js";
import type { RunModel } from "./run-model.js";
import { SidePanel, useFollow } from "./side-panel.js";
import type { RunActions } from "./use-run.js";

const ICONS = {
  skill: "M4 5a2 2 0 012-2h14v15H6a2 2 0 00-2 2zM4 20a2 2 0 002 2h14",
  tool: "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4L15 12l-3-3z",
  mcp: "M9 2v6M15 2v6M6 8h12v3a6 6 0 01-12 0zM12 17v5",
  failed: "M12 3a9 9 0 100 18 9 9 0 000-18zM8.5 8.5l7 7M15.5 8.5l-7 7",
};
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
    <section aria-label="Waiting for the Operator" className="side-panel-pinned run-panel-waiting">
      <h3>Waiting for the Operator: {step}</h3>
      <p>{question}</p>
      <textarea
        aria-label="Answer"
        placeholder="Your answer (Shift+Enter for a new line)"
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (text.trim() !== "") send();
        }}
      />
      <div className="side-panel-actions">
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
    <section aria-label="Pending approval" className="side-panel-pinned run-panel-waiting">
      <h3>Pending approval: {step}</h3>
      <pre aria-label={`Output awaiting approval from ${step}`}>{output}</pre>
      <textarea
        aria-label="Comment (required to reject)"
        placeholder="Comment (required to reject)"
        rows={4}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="side-panel-actions">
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
  const { question, pending } = model;
  const [hidden, setHidden] = useState(false);
  /** The sections the Operator opened or closed, against their own default. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const { ref: feed, following, setFollowing, onScroll } = useFollow();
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
    if (jumpTo) feed.current?.querySelector(`[data-key="${CSS.escape(jumpTo)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [feed, jumpTo, seen.picked]);

  const isOpen = (s: FeedSection) => chosen[s.key] ?? s.open;
  return (
    <SidePanel name="Run panel" title="Steps" widthKey="telemachus.runPanelWidth" hidden={hidden} onHidden={setHidden}>
      <div className="side-panel-feed" ref={feed} onScroll={onScroll}>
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
                  {s.continues && <p className="feed-continues">Continues the context of Step {s.continues}</p>}
                  {s.items.map((item, i) => (
                    <Item key={i} item={item} />
                  ))}
                  {s.output !== undefined && (
                    <details className="feed-output">
                      <summary>Output</summary>
                      <pre aria-label={`Output of ${s.name}`}>{s.output}</pre>
                    </details>
                  )}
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
        <button type="button" className="side-panel-latest" onClick={() => setFollowing(true)}>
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
    </SidePanel>
  );
}
