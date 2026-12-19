import { useState } from "react";
import { ModelProfileSelect } from "../model-profile-select.js";
import { SidePanel, useFollow } from "../side-panel.js";
import type { useGuide } from "./use-guide.js";
import { Notice } from "../notice.js";

const OPEN_KEY = "telemachus.guidePanelOpen";

/**
 * The Guide's panel, down the right side of Builder mode and built like the Run panel: its model, the conversation, and
 * the field to ask in pinned at the bottom. It starts hidden, and the browser remembers whether it was left open.
 */
export function GuidePanel({ guide }: { guide: ReturnType<typeof useGuide> }) {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === "true");
  const { ref, following, setFollowing, onScroll } = useFollow();
  const { choice } = guide;
  const onHidden = (hidden: boolean) => {
    setOpen(!hidden);
    localStorage.setItem(OPEN_KEY, String(!hidden));
    if (!hidden) setFollowing(true);
  };
  const ask = () => {
    setFollowing(true);
    guide.ask();
  };

  return (
    <SidePanel
      name="Guide panel"
      title="Guide"
      widthKey="telemachus.guidePanelWidth"
      hidden={!open}
      onHidden={onHidden}
    >
      <div className="guide-model">
        <ModelProfileSelect label="Guide Model Profile" value={choice} onChange={guide.choose} usableOnly />
      </div>
      <div role="log" aria-label="Conversation" className="side-panel-feed feed-body" ref={ref} onScroll={onScroll}>
        {guide.messages.length === 0 && (
          <p className="feed-note">Ask how to do something in the editor, or how to design a Workflow.</p>
        )}
        {guide.messages.map((message, i) => (
          <div key={i} className={`guide-message ${message.role}`}>
            <span className="visually-hidden">{message.role === "designer" ? "You: " : "Guide: "}</span>
            <p className={message.role === "designer" ? "feed-answer" : "feed-reply"}>{message.text}</p>
          </div>
        ))}
      </div>
      {!following && (
        <button type="button" className="side-panel-latest" onClick={() => setFollowing(true)}>
          Jump to latest
        </button>
      )}
      <form
        className="side-panel-pinned"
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
        <textarea
          aria-label="Your question"
          placeholder="Your question (Shift+Enter for a new line)"
          rows={4}
          value={guide.text}
          onChange={(e) => guide.setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter makes a new line. Not while an input method is composing.
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            ask();
          }}
        />
        <div className="side-panel-actions">
          {guide.pending && (
            <button type="button" onClick={guide.stop}>
              Stop
            </button>
          )}
          <button type="submit" disabled={!guide.canSend}>
            Send
          </button>
        </div>
      </form>
    </SidePanel>
  );
}
