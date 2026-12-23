import { ModelProfileSelect } from "../model-profile-select.js";
import { Composer } from "../composer.js";
import { Markdown } from "../readable.js";
import { useFollow } from "../feed-panel.js";
import type { useGuide } from "./use-guide.js";
import { Notice } from "../notice.js";

/**
 * What the Guide's band holds, built like the Run panel: its model, the conversation, and the field to ask in pinned at
 * the bottom.
 */
export function GuidePanel({ guide }: { guide: ReturnType<typeof useGuide> }) {
  const { ref, following, setFollowing, onScroll } = useFollow();
  const { choice } = guide;
  const ask = () => {
    setFollowing(true);
    guide.ask();
  };

  return (
    <div className="feed-panel guide-panel">
      <div className="guide-model">
        <ModelProfileSelect label="Guide Model Profile" value={choice} onChange={guide.choose} usableOnly />
      </div>
      <div role="log" aria-label="Conversation" className="feed-panel-feed feed-body" ref={ref} onScroll={onScroll}>
        {guide.messages.length === 0 && (
          <p className="feed-note">Ask how to do something in the editor, or how to design a Workflow.</p>
        )}
        {guide.messages.map((message, i) => (
          <div key={i} className={`guide-message ${message.role}`}>
            <span className="visually-hidden">{message.role === "designer" ? "You: " : "Guide: "}</span>
            {message.role === "designer" ? (
              <p className="feed-answer">{message.text}</p>
            ) : (
              <Markdown text={message.text} />
            )}
          </div>
        ))}
      </div>
      {!following && (
        <button type="button" className="feed-panel-latest" onClick={() => setFollowing(true)}>
          Jump to latest
        </button>
      )}
      <form
        className="feed-panel-pinned"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        {guide.pending && <p role="status">The Guide is answering…</p>}
        {guide.error && (
          <Notice
            level="error"
            className="guide-error"
            action={
              <button type="button" disabled={!choice} onClick={guide.retry}>
                Try again
              </button>
            }
          >
            {guide.error}
          </Notice>
        )}
        <Composer
          label="Your question"
          placeholder="Your question (Shift+Enter for a new line)"
          value={guide.text}
          onChange={guide.setText}
          onSend={ask}
        >
          {guide.pending && (
            <button type="button" onClick={guide.stop}>
              Stop
            </button>
          )}
          <button type="submit" className="primary" disabled={!guide.canSend}>
            Send
          </button>
        </Composer>
      </form>
    </div>
  );
}
